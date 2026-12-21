"""Local Git fixtures for the upstream sync assistant. No network, pushes or app."""

import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import patches
import sync
from nightly import CONFIG, run


def git(*args):
    return run("git", *args)


def change(**files):
    for name, content in files.items():
        path = Path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content + "\n")
    git("add", ".")
    git("commit", "-qm", "fixture")
    return git("rev-parse", "HEAD")


ICON = "src-tauri/icons/icon.png"
OPS = "crates/ide-host/src/ops/build.rs"
SNAP = "src-tauri/tests/commands.snap"
HOST_TEST = "crates/ide-host/tests/lite.rs"
TS = "src/features/editor.ts"
TS_TEST = "src/features/lite.test.ts"
BASE = '{\n  "version": "0.1.0", "product": "stock"}'
LOCAL = BASE.replace("stock", "lite")
BUMP = BASE.replace("0.1.0", "0.1.1")


class Sync(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.output = self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(patch.multiple(sync, FORK=temp.name, UPSTREAM=temp.name))
        git("init", "-q", "-b", "lite")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgSign", "false")
        change(**{CONFIG: BASE, ICON: "old", "editor": "old", OPS: "old", SNAP: "hint always  async",
                  "crates/ide-host/Cargo.toml": '[package]\nname = "ide-host"',
                  HOST_TEST: "// suite", TS: "old", TS_TEST: "// suite"})
        git("branch", "main")
        self.lite = change(**{CONFIG: LOCAL, ICON: "blink", "editor": "lite"})
        self.enterContext(patch.object(sync, "LITE_ROOT", self.lite))
        git("switch", "-q", "main")

    def detach(self):
        self.upstream = git("rev-parse", "HEAD")
        git("switch", "-q", "--detach", self.lite)

    def test_advisory_uses_both_tips_and_reports_renames_away(self):
        path = "src/features/vcs/logStore.ts"
        git("switch", "-q", "lite")
        ours = change(**{path: "shared"})
        git("switch", "-q", "main")
        git("mv", CONFIG, "other.json")
        theirs = change(**{path: "shared", "editor": "new"})
        patches.report(ours, theirs)
        report = self.output.getvalue()
        self.assertIn("same at both tips  " + path, report)
        self.assertIn("different  " + CONFIG, report)
        self.assertNotIn("[index]", report)
        self.assertEqual(git("status", "--porcelain"), "")
        self.assertEqual(git("rev-parse", "HEAD"), theirs)

    def test_advisory_never_fetches_missing_commits(self):
        git("config", "remote.origin.promisor", "true")
        git("config", "remote.origin.url", Path.cwd().as_uri())
        trace = Path.cwd() / "trace"
        with patch.dict(os.environ, GIT_TRACE=str(trace)), self.assertRaises(SystemExit):
            patches.report(self.lite, "0" * 40)
        self.assertNotIn("git fetch", trace.read_text())
        with self.assertRaises(SystemExit):
            patches.report("HEAD", self.lite)

    def test_clean_repeated_and_stale(self):
        change(extra="new")
        self.detach()
        sync.sync()
        self.assertEqual(git("rev-parse", "HEAD"), self.lite)
        sync.sync(True)
        self.assertEqual(git("show", ":extra"), "new")
        git("commit", "-qm", "reviewed merge")
        sync.sync(verify="HEAD")
        sync.sync(verify=git("rev-parse", "HEAD"), auto=True)
        sync.sync(True)
        self.assertIn("Already prepared", self.output.getvalue())
        Path("extra").write_text("different")
        git("commit", "--amend", "--no-edit", "-qa")
        with self.assertRaisesRegex(SystemExit, "differs from the clean"):
            sync.sync(verify="HEAD")
        git("branch", "-f", "main", "HEAD")
        with self.assertRaisesRegex(SystemExit, "Stale"):
            sync.sync(verify="HEAD")
        self.assertEqual(git("rev-parse", "lite"), self.lite)

    def test_brand_and_version_only(self):
        change(**{CONFIG: BUMP, ICON: "upstream", "editor": "other"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve upstream conflicts"):
            sync.sync()
        sync.sync(report=True)
        with self.assertRaisesRegex(SystemExit, "Resolve manually.*\neditor"):
            sync.sync(True)
        self.assertEqual(git("show", ":" + ICON), "blink")
        self.assertEqual(git("show", ":" + CONFIG), LOCAL.replace("0.1.0", "0.1.1"))
        self.assertEqual(git("diff", "--name-only", "--diff-filter=U"), "editor")
        self.assertEqual(git("rev-parse", "HEAD"), self.lite)
        with self.assertRaisesRegex(SystemExit, "Unfinished"):
            sync.sync(True)
        # The editor resolution is eligible, including the retained icon and version bump.
        merge = change(editor="resolved")
        sync.sync(verify=merge, auto=True)
        Path("unrelated").write_text("also changed")
        git("add", ".")
        git("commit", "--amend", "--no-edit", "-q")
        with self.assertRaisesRegex(SystemExit, "outside conflicted paths"):
            sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_auto_blocks_sensitive_inputs_even_if_resolved_away(self):
        change(**{".github/workflows/build.yml": "sensitive", "editor": "other"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.sync(verify=change(editor="resolved"), auto=True)
        git("rm", ".github/workflows/build.yml")
        git("commit", "--amend", "--no-edit", "-q")
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.check_auto(git("merge-base", self.lite, self.upstream), self.upstream, self.lite, "HEAD")

    def merged(self, **files):
        change(**files)
        self.detach()
        sync.sync(True)
        return change()

    def test_corrected_host_module_reuses_review_branch(self):
        merge = self.merged(**{OPS: "lookup"})
        sync.sync(verify=merge, auto=True)
        fix = change(**{OPS: "guarded lookup", SNAP: "hint trusted async",
                        HOST_TEST: "// suite\n#[test]\nfn lite_guard() { assert!(restricted()); }"})
        sync.sync(verify=fix, auto=True)
        sync.sync(True)
        self.assertIn("Already prepared", self.output.getvalue())
        with self.assertRaisesRegex(SystemExit, "parents"):
            sync.sync(verify=change(**{OPS: "one more"}), auto=True)

    def test_nested_build_module_passes_all_routes_without_an_exception(self):
        module = "crates/ide-host/src/other/deep/build.rs"
        head = self.merged(**{module: "application"})
        sync.sync(verify=head, auto=True)
        self.assertNotIn("Review " + repr(module), self.output.getvalue())
        for trailer, recovery in (("Lite-Preserve: yes", False), ("Lite-Recovery: keep defaults", True)):
            git("commit", "--amend", "-qm", "Review", "-m", trailer)
            sync.sync(verify=git("rev-parse", "HEAD"), auto=True, recovery=recovery)

    def test_build_scripts_follow_pinned_manifests(self):
        pkg = "crates/ide-host/"
        custom = pkg + "src/other/build.rs"
        alternate = pkg + "src/generate.rs"
        baseline = change(**{"crates/first/Cargo.toml": '[package]\nname="first"\nbuild="../ide-host/src/other/build.rs"',
                             "crates/second/Cargo.toml": '[package]\nname="second"\nbuild="../ide-host/src/generate.rs"',
                             pkg + "src/inner/Cargo.toml": '[package]\nname="inner"'})
        for path in (pkg + "build.rs", pkg + "src/inner/build.rs", custom, alternate, pkg + "src/trust/build.rs"):
            with self.subTest(path=path):
                git("switch", "-q", "--detach", baseline)
                current = change(**{path: "changed"})
                git("switch", "-q", "--detach", self.lite)
                with self.assertRaisesRegex(SystemExit, "Maintainer review"):
                    sync.check_auto(baseline, current, baseline, current)
                for recovery in (False, True):
                    with self.assertRaisesRegex(SystemExit, "Maintainer review"):
                        sync.check_preserved(baseline, current, current, {path}, current, set(), recovery)

    def test_explicit_build_setting_and_old_tree_are_respected(self):
        path = "crates/ide-host/build.rs"
        manifest = "crates/ide-host/Cargo.toml"
        start = change(**{path: "executable"})
        disabled = change(**{manifest: '[package]\nname="ide-host"\nbuild=false'})
        end = change(**{path: "inactive"})
        sync.check_auto(disabled, end, disabled, end)
        self.assertEqual(sync.script_changes({path}, start, end), {path})

    def test_correction_cannot_downgrade_trust_or_skip_test_registration(self):
        merge = self.merged(**{OPS: "lookup", SNAP: "hint trusted async"})
        with self.assertRaisesRegex(SystemExit, "Only tighten"):
            fix = change(**{OPS: "edit", SNAP: "hint always  async", HOST_TEST: "// suite\n#[test]\nfn lite_x() {}"})
            sync.sync(verify=fix, auto=True)
        git("reset", "--hard", merge)
        with self.assertRaisesRegex(SystemExit, "Append"):
            sync.sync(verify=change(**{OPS: "edit", HOST_TEST: "// suite\nfn lite_x() {}"}), auto=True)

    def test_correction_requires_bounded_source_and_new_hosted_test(self):
        merge = self.merged(**{TS: "upstream"})
        fix = {TS: "fixed", TS_TEST: '// suite\nit("covers the fix", () => expect(ok()).toBe(true))'}
        sync.sync(verify=change(**fix), auto=True)
        for extra in ({TS_TEST: "// suite"}, {TS_TEST: "replace suite"}, {TS_TEST: "// suite\n// comment"},
                      {TS: "upstream"}, {TS: "x\n" * 120}, {TS: "binary\0"}, {"src/unrelated.ts": "new"},
                      {"lite/sync.py": "policy"}, {SNAP: "hint trusted async"}):
            with self.subTest(extra=extra), self.assertRaises(SystemExit):
                git("reset", "--hard", merge)
                sync.sync(verify=change(**(fix | extra)), auto=True)

    def test_correction_cannot_hide_sensitive_input_or_rewrite_merge(self):
        self.merged(**{TS: "upstream", "crates/other/build.rs": "script"})
        fix = {TS: "fixed", TS_TEST: '// suite\nit("fix", test)'}
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.sync(verify=change(**fix), auto=True)
        git("reset", "--hard", "HEAD^")
        Path(TS).write_text("extra edit")
        git("commit", "--amend", "--no-edit", "-qa")
        with self.assertRaisesRegex(SystemExit, "differs from the clean"):
            sync.sync(verify=change(**fix), auto=True)

    def test_auto_blocks_packaging_drift_and_renames(self):
        git("mv", ICON, "moved")
        change(**{CONFIG: BUMP.replace("stock", "other")})
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.check_auto("main^", "main", "lite", "lite")
        self.assertFalse(sync.version_only("main^", "main", CONFIG))
        for path in ("lite/nightly.py", "src-tauri/Info.plist", "src-tauri/capabilities/default.json",
                     "scripts/release-prepare.ts", "crates/ide-host/src/trust.rs", "src/platform/updateSource.ts"):
            self.assertRegex(path, sync.REVIEW)

    def test_rename_to_brand_path_is_manual(self):
        destination = "src-tauri/icons/StoreLogo.png"
        git("mv", ICON, destination)
        change(**{destination: "old\nnew"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertNotIn("Resolved " + destination, self.output.getvalue())
        self.assertTrue(git("ls-files", "-u"))

    def test_invalid_config_does_not_hide_other_conflicts(self):
        change(**{CONFIG: "{}", "src/platform/updateSource.ts": "changed"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertIn("Review 'src/platform/updateSource.ts'", self.output.getvalue())
        self.assertEqual(git("diff", "--name-only", "--diff-filter=U"), CONFIG)

    def test_packaging_and_delete_require_review(self):
        git("rm", ICON)
        change(**{CONFIG: BUMP.replace("stock", "other")})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        self.assertEqual(set(git("diff", "--name-only", "--diff-filter=U").splitlines()), {ICON, CONFIG})

    def test_noop_and_dirty_or_attached_checkout(self):
        sync.sync(True)
        self.assertIn("Already integrated", self.output.getvalue())
        change(extra="new")
        with self.assertRaisesRegex(SystemExit, "detached"):
            sync.sync(True)
        self.detach()
        Path("editor").write_text("unsaved")
        with self.assertRaisesRegex(SystemExit, "detached"):
            sync.sync(True)
        self.assertEqual(Path("editor").read_text(), "unsaved")

    def test_remote_moved_during_planning(self):
        change(extra="new")
        self.detach()
        pair = self.lite, self.upstream
        with patch.object(sync, "heads", side_effect=[pair, pair[::-1]]):
            with self.assertRaisesRegex(SystemExit, "Stale"):
                sync.sync(True)
        self.assertFalse(git("branch", "--list", "sync/*"))

    def test_snapshot_stays_fixed_through_two_advances_and_binds_review(self):
        pin = change(feature="one")
        first = change(agents="two")
        second = change(endpoints="three")
        self.detach()
        pair = self.lite, pin
        with patch.object(sync, "heads", side_effect=[pair, (self.lite, first), (self.lite, second)]):
            sync.sync(True, snapshot=pin)
        merge = change()
        self.assertEqual(git("rev-parse", "HEAD^2"), pin)
        self.assertEqual(sync.changes(self.lite, merge), {"feature"})
        sync.sync(verify=merge, auto=True, snapshot=pin, reviewed_through=second)
        for args, reason in (({}, "parents"), (dict(snapshot=first), "parents"),
                             (dict(snapshot=pin, reviewed_through=first), "Stale review"),
                             (dict(reviewed_through=second), "requires a snapshot"),
                             (dict(snapshot=pin[:9]), "full upstream")):
            with self.subTest(args=args), self.assertRaisesRegex(SystemExit, reason):
                sync.sync(verify=merge, auto=True, **args)
        git("branch", "-f", "lite", merge)
        with self.assertRaisesRegex(SystemExit, "advance"):
            sync.sync(verify=merge, auto=True, snapshot=pin)

    def test_rewrite_before_first_observation_loses_prior_integration(self):
        # The integrated commit is the second parent of a merge inside a PR.
        integrated = change(prior="feature")
        self.detach()
        git("merge", "--no-ff", "-qm", "integration", integrated)
        correction = change(note="correction")
        git("switch", "-q", "lite")
        git("merge", "--no-ff", "-qm", "PR", correction)
        git("switch", "-q", "main")
        change(next="feature")
        sync.sync(report=True)
        git("reset", "--hard", integrated + "^")
        rewrite = change(other="different history")
        for pin in (None, rewrite):
            with self.assertRaisesRegex(SystemExit, "lost an integrated commit"):
                sync.sync(report=True, snapshot=pin)
        # Even retaining the old tip as a side parent isn't a first-parent extension.
        git("merge", "--no-ff", "-qm", "side", integrated)
        with self.assertRaisesRegex(SystemExit, "lost an integrated commit"):
            sync.sync(report=True)

    def test_snapshot_rejects_side_parents_rewrites_and_moving_review_inputs(self):
        pin = change(feature="one")
        live = change(next="two")
        side = git("commit-tree", "main^{tree}", "-p", pin, "-m", "side")
        mixed = git("commit-tree", "main^{tree}", "-p", live, "-p", side, "-m", "merge")
        self.detach()
        git("branch", "-f", "main", mixed)
        with self.assertRaisesRegex(SystemExit, "first-parent"):
            sync.sync(report=True, snapshot=side)
        git("branch", "-f", "main", live)
        for fork, tip, reviewed, reason in ((self.lite, side, None, "first-parent"),
                                            (self.lite, mixed, live, "Stale review"),
                                            (mixed, live, None, "Stale inputs")):
            with patch.object(sync, "heads", side_effect=[(self.lite, live), (fork, tip)]):
                with self.subTest(reason=reason), self.assertRaisesRegex(SystemExit, reason):
                    sync.sync(report=True, snapshot=pin, reviewed_through=reviewed)
        git("branch", "-f", "main", pin + "^")
        with self.assertRaisesRegex(SystemExit, "first-parent"):
            sync.sync(report=True, snapshot=pin)

    def preserve(self):
        git("add", ".")
        git("commit", "-qm", "Keep Lite boundaries", "-m", "Lite-Preserve: yes")
        return git("rev-parse", "HEAD")

    def recovery(self, *omit):
        trailers = ["Lite-Recovery: preserve existing access"]
        trailers.extend("Lite-Omit: " + sha + " would expand access" for sha in omit)
        git("add", ".")
        git("commit", "-qm", "Repair", "-m", "\n".join(trailers))
        return git("rev-parse", "HEAD")

    def test_requested_exclusion_binds_pins_omission_and_entire_delta(self):
        omitted = change(**{TS: "paired", "companion": "new"})
        old = self.merged(**{"src/other.ts": "keep"})
        note = f"Lite-Recovery: protect access\nLite-Resubmission: yes\nLite-Omit: {omitted} paired commands"

        def rebuild(message=note, edits=None):
            git("reset", "--hard", old)
            git("restore", "--staged", "--worktree", "--source=" + omitted + "^", "--", TS, "companion")
            for path, data in (edits or {}).items():
                Path(path).write_text(data)
            git("commit", "-qa", "--amend", "-m", "Review again", "-m", message)
            return git("rev-parse", "HEAD")

        new = rebuild()
        sync.check_exclusion(old, new, omitted)
        for before, after, drop, reason in (
                (new, old, omitted, "marked"),
                (old, rebuild(note.replace("yes", "no")), omitted, "marker"),
                (old, rebuild(note + "\nLite-Resubmission: yes"), omitted, "marker"),
                (old, new, self.upstream, "requested omission"),
                (old, rebuild(note + f"\nLite-Omit: {self.upstream} unrelated"), omitted, "requested omission"),
                (old, rebuild(edits={TS: "different"}), omitted, "reversal"),
                (old, rebuild(edits={"src/other.ts": "unrelated"}), omitted, "requested change")):
            with self.subTest(reason=reason), self.assertRaisesRegex(SystemExit, reason):
                sync.check_exclusion(before, after, drop)
        git("branch", "-f", "main", omitted)
        with self.assertRaisesRegex(SystemExit, "parents"):
            sync.check_exclusion(old, new, omitted)
        next_tip = git("commit-tree", "HEAD^{tree}", "-p", self.upstream, "-m", "later")
        git("branch", "-f", "main", next_tip)
        sync.check_exclusion(old, new, omitted, snapshot=self.upstream, reviewed_through=next_tip)
        with self.assertRaisesRegex(SystemExit, "Stale review"):
            sync.check_exclusion(old, new, omitted, snapshot=self.upstream, reviewed_through=self.upstream)

    def test_requested_exclusion_can_restore_a_conflicted_lite_guard(self):
        omitted = change(editor="remote commands")
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        old = change(editor="Lite and remote commands")
        note = f"Lite-Recovery: restore guard\nLite-Resubmission: yes\nLite-Omit: {omitted} access"
        new = git("commit-tree", self.lite + "^{tree}", "-p", self.lite, "-p", omitted, "-m", f"Again\n\n{note}")
        sync.check_exclusion(old, new, omitted)
        git("switch", "-q", "--detach", new)
        extra = change(editor="another attempt")
        with self.assertRaisesRegex(SystemExit, "one review revision"):
            sync.check_exclusion(old, extra, omitted)
        with self.assertRaisesRegex(SystemExit, "single recovery merge"):
            sync.sync(verify=extra, recovery=True)

    def test_recovery_reverses_a_whole_commit_and_binds_the_correction(self):
        change(**{"Cargo.lock": "one", TS: "feature"})
        omitted = change(**{"Cargo.lock": "one\ntwo", "peer.rs": "access"})
        change(other="later")
        self.detach()
        sync.sync(True)
        git("restore", "--source=" + omitted + "^", "--staged", "--worktree", "--", "Cargo.lock", "peer.rs")
        merge = self.recovery(omitted)
        with self.assertRaisesRegex(SystemExit, "separate recovery"):
            sync.sync(verify=merge, auto=True)
        sync.sync(verify=merge, recovery=True)
        regression = '// suite\nit("keeps quiet", check)'
        head = change(**{TS: "quiet", TS_TEST: regression})
        sync.sync(verify=head, recovery=True)
        self.assertEqual(git("rev-parse", "HEAD^"), merge)
        for name, text in (("Cargo.lock", "different"), ("lite/sync.py", "new"), (TS, "x\n" * 201),
                           (TS_TEST, 'it("replacement", check)')):
            git("reset", "--hard", merge)
            with self.subTest(name=name), self.assertRaises(SystemExit):
                sync.sync(verify=change(**{TS: "fix", TS_TEST: regression, name: text}), recovery=True)
        git("branch", "-f", "main", head)
        with self.assertRaisesRegex(SystemExit, "parents"):
            sync.sync(verify=head, recovery=True)

    def test_recovery_limits_application_and_hosted_tests_across_revisions(self):
        change(**{TS: "feature", OPS: "upstream"})
        self.detach()
        sync.sync(True)
        Path(OPS).write_text("upstream\n" + "repair\n" * 43)
        Path(HOST_TEST).write_text("// suite\n" + "// coverage\n" * 77)
        merge = self.recovery()
        sync.sync(verify=merge, recovery=True)
        app = "feature" + "\nfix" * 157
        suite = '// suite\nit("covers repair", check)' + "\n// coverage" * 42
        sync.sync(verify=change(**{TS: app, TS_TEST: suite}), recovery=True)

        for extra, scope in (({TS: app + "\nextra"}, "application"),
                             ({TS_TEST: suite + "\nextra"}, "test"),
                             ({TS_TEST: "binary\0"}, "test")):
            git("reset", "--hard", merge)
            with self.subTest(scope=scope), self.assertRaisesRegex(SystemExit, "recovery " + scope):
                sync.sync(verify=change(**({TS: app, TS_TEST: suite} | extra)), recovery=True)

    def test_private_draft_reports_only_size_holds_and_never_passes(self):
        pin = change(**{TS: "feature"})
        change(later="pending")
        self.detach()
        sync.sync(True, snapshot=pin)
        Path(TS).write_text("feature\n" + "repair\n" * 154)
        Path(TS_TEST).write_text("// suite\n" + "// coverage\n" * 75)
        merge = self.recovery()
        sync.sync(verify=merge, snapshot=pin, recovery=True)
        for app, tests, scope in ((154, 121, "test"), (201, 75, "application")):
            Path(TS).write_text("feature\n" + "repair\n" * app)
            Path(TS_TEST).write_text("// suite\n" + "// coverage\n" * tests)
            git("commit", "--amend", "-qa", "--no-edit")
            draft = git("rev-parse", "HEAD")
            with self.assertRaisesRegex(SystemExit, "recovery " + scope):
                sync.sync(verify=draft, snapshot=pin, recovery=True)
            with self.assertRaises(SystemExit) as result:
                sync.sync(verify=draft, snapshot=pin, repair_draft=True)
            self.assertEqual(result.exception.code, 3)
            self.assertEqual(self.output.getvalue().splitlines()[-1],
                             f"PRIVATE REPAIR DRAFT {draft} application={app} test={tests}")
        for files, reason in (({TS: "feature"}, "Within recovery"),
                              ({TS_TEST: "binary\0"}, "Binary recovery"),
                              ({"lite/sync.py": "unrelated"}, "sensitive recovery")):
            git("reset", "--hard", draft)
            for path, value in files.items():
                Path(path).parent.mkdir(parents=True, exist_ok=True)
                Path(path).write_text(value)
            git("add", ".")
            git("commit", "--amend", "-q", "--no-edit")
            with self.subTest(reason=reason), self.assertRaisesRegex(SystemExit, reason):
                sync.sync(verify=git("rev-parse", "HEAD"), snapshot=pin, repair_draft=True)

    def test_recovery_rejects_foreign_omissions_and_manual_lock_or_ci_edits(self):
        change(**{"Cargo.lock": "one", TS: "feature"})
        self.detach()
        sync.sync(True)
        for name, text, omit in ((TS, "repair", [self.lite]), ("Cargo.lock", "other", []),
                                 (".github/workflows/check.yml", "modified", []), (SNAP, "hint untrusted async", [])):
            git("reset", "--hard", self.lite)
            git("merge", "--no-commit", "--no-ff", self.upstream)
            Path(name).parent.mkdir(parents=True, exist_ok=True)
            Path(name).write_text(text)
            with self.subTest(name=name), self.assertRaises(SystemExit):
                sync.sync(verify=self.recovery(*omit), recovery=True)

    def test_recovery_keeps_installer_and_existing_trust_decisions(self):
        window = "settings\nuse ide_core::updates::UpdateInfo;\ninstall\nide_command::desktop_domain!(app_update);"
        trust = "    pub fn allowed() {\n        check();\n    }"
        helper = "    pub(crate) fn root(&self, p: &Path) -> IdeResult<Option<PathBuf>> {\n        Ok(None)\n    }\n"
        change(**{sync.WINDOW: window, sync.TRUST: trust})
        git("switch", "-q", "lite")
        git("merge", "-q", "main")
        self.lite = change(**{sync.WINDOW: "local " + window})
        git("switch", "-q", "main")
        change(**{sync.WINDOW: "incoming " + window, sync.TRUST: helper + trust})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        Path(sync.WINDOW).write_text("async " + window + "\n")
        merge = self.recovery()
        sync.sync(verify=merge, recovery=True)
        for path, text in ((sync.WINDOW, window.replace("install", "replace")),
                           (sync.TRUST, trust.replace("check();", "grant();"))):
            git("reset", "--hard", merge)
            Path(path).write_text(text)
            git("commit", "-qa", "--amend", "--no-edit")
            with self.subTest(path=path), self.assertRaises(SystemExit):
                sync.sync(verify=git("rev-parse", "HEAD"), recovery=True)

    def test_preserve_omits_infrastructure_and_resolves_an_application_conflict(self):
        workflow = ".github/workflows/check.yml"
        windows = "src-tauri/src/windows_update.rs"
        change(**{workflow: "permissions: write-all", windows: "relaunch", ICON: "new",
                  "editor": "upstream", TS: "feature"})
        self.detach()
        with self.assertRaisesRegex(SystemExit, "Resolve manually"):
            sync.sync(True)
        git("restore", "--source=HEAD", "--staged", "--worktree", "--", workflow, windows)
        Path("editor").write_text("resolved")
        merge = self.preserve()
        sync.sync(verify=merge)
        sync.sync(verify=merge, auto=True)
        self.assertEqual(git("show", "HEAD:" + TS), "feature")
        for path in (workflow, windows, ICON, "lite/sync.py", "src-tauri/capabilities/default.json"):
            with self.subTest(path=path), self.assertRaises(SystemExit):
                git("reset", "--hard", merge)
                Path(path).parent.mkdir(parents=True, exist_ok=True)
                Path(path).write_text("land change")
                git("add", ".")
                git("commit", "--amend", "--no-edit", "-q")
                sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_preserve_clean_merge_can_drop_complete_hunks_only(self):
        # Use separated edits so the omitted part cannot smuggle a new replacement.
        common = "\n".join(str(n) for n in range(20))
        change(**{TS: common})
        self.lite = git("rev-parse", "HEAD")
        git("branch", "-f", "lite", self.lite)
        self.enterContext(patch.object(sync, "LITE_ROOT", self.lite))
        change(**{TS: "grant\n" + common + "\nfeature", ".github/build": "unsafe"})
        self.detach()
        sync.sync(True)
        git("restore", "--source=HEAD", "--staged", "--worktree", "--", ".github/build")
        Path(TS).write_text(common + "\nfeature\n")
        merge = self.preserve()
        sync.sync(verify=merge, auto=True)
        Path(TS).write_text(common + "\ninvented\n")
        git("commit", "--amend", "--no-edit", "-qa")
        with self.assertRaisesRegex(SystemExit, "Only omit"):
            sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_preserve_blocks_trust_dispatcher_build_and_mode_changes(self):
        mobile = "src-tauri/src/mobile.rs"
        change(**{sync.TRUST: "allow", SNAP: "hint trusted async", mobile: "dispatcher.add()",
                  "crates/new/build.rs": "run", OPS: "application"})
        self.detach()
        sync.sync(True)
        git("restore", "--source=HEAD", "--staged", "--worktree", "--", sync.TRUST, mobile, "crates/new/build.rs")
        merge = self.preserve()
        sync.sync(verify=merge, auto=True)
        for path in (sync.TRUST, mobile, "crates/new/build.rs", OPS):
            with self.subTest(path=path), self.assertRaises(SystemExit):
                git("reset", "--hard", merge)
                git("restore", "--source=main", "--staged", "--worktree", "--", path)
                if path == OPS:
                    git("update-index", "--chmod=+x", path)
                git("commit", "--amend", "--no-edit", "-q")
                sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_preserve_guards_existing_command_classes(self):
        change(**{SNAP: "hint outside_project async"})
        self.detach()
        sync.sync(True)
        with self.assertRaisesRegex(SystemExit, "trust changed"):
            sync.sync(verify=self.preserve(), auto=True)

    def test_manifest_dependency_metadata_cannot_add_hooks(self):
        pkg, cargo = "package.json", "Cargo.toml"
        baseline = change(**{pkg: '{"scripts":{"build":"same"}}', cargo: "[workspace]"})
        good = change(**{pkg: '{"scripts":{"build":"same"},"dependencies":{"lib":"^1.2.3"}}',
                         cargo: '[workspace.dependencies]\nide-x = { path = "crates/ide-x" }'})
        for path in (pkg, cargo):
            self.assertTrue(sync.manifest(path, baseline, good))
        for text in ('{"scripts":{"build":"changed"}}', '{"scripts":{"build":"same"},"dependencies":{"x":"file:."}}'):
            self.assertFalse(sync.manifest(pkg, baseline, change(**{pkg: text})))
        for text in ('[package]\nbuild = "new.rs"', '[workspace.dependencies]\nx = { path = "/tmp" }',
                     '[workspace.dependencies]\nx = { git = "remote" }', '[build-dependencies]\nx = "1"'):
            self.assertFalse(sync.manifest(cargo, baseline, change(**{cargo: text})))

    def test_two_review_fixes_require_additive_hosted_coverage(self):
        store = "src/features/vcs/store.ts"
        suite = "src/features/vcs/__tests__/logRefDownloads.test.tsx"
        merge = self.merged(**{TS: "feature", store: "incoming", suite: "// tests"})
        fix = {TS: "prevent scans", store: "avoid stale refresh", TS_TEST: '// suite\nit("idle", checkIdle)',
               suite: '// tests\nit("late refresh", checkRefresh)'}
        sync.sync(verify=change(**fix), auto=True)
        git("reset", "--hard", merge)
        with self.assertRaisesRegex(SystemExit, "Append"):
            sync.sync(verify=change(**(fix | {suite: 'it("removed existing tests", noop)'})), auto=True)

    def test_preserve_service_shutdown_only(self):
        anchor = "                self.processes.kill_project(&project.root);"
        start = "guard();\n" + "\n".join(f"line{i};" for i in range(10))
        self.lite = change(**{sync.TRUST: start + "\n" + anchor})
        git("branch", "-f", "lite", self.lite)
        self.enterContext(patch.object(sync, "LITE_ROOT", self.lite))
        shutdown = "                project.preview.stop();\n" + anchor
        change(**{sync.TRUST: start.replace("guard", "grant") + "\n" + shutdown})
        self.detach()
        sync.sync(True)
        Path(sync.TRUST).write_text(start + "\n" + shutdown + "\n")
        sync.sync(verify=self.preserve(), auto=True)
        git("restore", "--source=main", "--staged", "--worktree", "--", sync.TRUST)
        git("commit", "--amend", "--no-edit", "-q")
        with self.assertRaisesRegex(SystemExit, "Maintainer review"):
            sync.sync(verify=git("rev-parse", "HEAD"), auto=True)

    def test_mobile_registration_includes_indirect_keys_and_handler_bodies(self):
        mobile = "src-tauri/src/mobile.rs"
        original = ('const PROJECTS_COMMAND: &str = "recent_projects";\n'
                    'dispatcher.add(PROJECTS_COMMAND, TrustClass::Always, |_| {\n'
                    '    list_recent()\n});\nfn host_names() {}\n// label')
        baseline = change(**{mobile: original})
        sync.check_access(baseline, change(**{mobile: original + " updated"}))
        for edit in (original.replace("recent_projects", "other_command"),
                     original.replace("list_recent()", "list_all()"),
                     original + "\ndispatcher.add(x);"):
            with self.subTest(edit=edit), self.assertRaisesRegex(SystemExit, "dispatcher"):
                sync.check_access(baseline, change(**{mobile: edit}))

    def test_promote_target_registry_dependency_without_changing_it(self):
        path = "crates/ide-core/Cargo.toml"
        old = change(**{path: """[target.'cfg(windows)'.dependencies]
anyhow = "1" """})
        for spec in ('"1"', '"2"', '{ git = "remote" }', '{ path = "../anyhow" }'):
            head = change(**{path: f'[dependencies]\nanyhow = {spec}'})
            self.assertEqual(sync.manifest(path, old, head), spec == '"1"')
        for section in ("dev-dependencies", "workspace.dependencies", "target.'cfg(unix)'.dependencies"):
            self.assertFalse(sync.manifest(path, old, change(**{path: f'[{section}]\nanyhow = "1"'})))
        self.assertFalse(sync.manifest(path, old, change(**{path: '[dependencies]'})))

    def test_new_plugin_fixture_has_only_the_existing_sdk_and_profile(self):
        root = "crates/ide-plugin/tests/fixtures/"
        path = root + "demo/Cargo.toml"
        template = """[package]
name = "openidea-test-commit"
version = "0.1.0"
edition = "2024"
publish = false
[workspace]
[lib]
crate-type = ["cdylib", "rlib"]
[dependencies]
openidea-plugin = { path = "../../../../../sdk/rust/openidea-plugin" }
[profile.release]
opt-level = "s"
lto = true
strip = true
codegen-units = 1
panic = "abort" """
        old = change(**{root + "commit/Cargo.toml": template})
        good = template.replace("test-commit", "plugin-demo")
        self.assertTrue(sync.manifest(path, old, change(**{path: good})))
        for bad in (template, good.replace("sdk/rust", "other"), good.replace("false", "true"),
                    good + '\n[build-dependencies]\nx = "1"', good + '\n[patch.crates-io]\nx = "1"'):
            self.assertFalse(sync.manifest(path, old, change(**{path: bad})))

    def test_desktop_only_allows_reviewed_ui_features(self):
        path = "src-tauri/Cargo.toml"
        original = '[dependencies]\ntauri = { version = "2.13", features = ["tray-icon"] }'
        old = change(**{path: original})
        good = original.replace('"tray-icon"', '"image-png", "tray-icon"')
        self.assertTrue(sync.manifest(path, old, change(**{path: good})))
        for bad in (good.replace("image-png", "devtools"), good.replace("2.13", "2.14"),
                    good + '\nx = "1"', good + '\n[build-dependencies]\nx = "1"'):
            self.assertFalse(sync.manifest(path, old, change(**{path: bad})))

    def test_mobile_path_dependency_must_be_in_crates(self):
        manifest = "mobile/Cargo.toml"
        baseline = change(**{manifest: "[dependencies]"})
        for prefix in ("../", "../crates/"):
            head = change(**{manifest: f'[dependencies]\nide-x = {{ path = "{prefix}ide-x" }}'})
            self.assertEqual(sync.manifest(manifest, baseline, head), prefix == "../crates/")
