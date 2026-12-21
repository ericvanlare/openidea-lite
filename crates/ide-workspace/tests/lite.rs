use ide_workspace::{SettingsScope, SettingsStore, settings::*, settings_sync};
use serde_json::json;

#[test]
fn lite_global_policy_is_stable_across_roots_and_saves() {
    let home = tempfile::tempdir().unwrap();
    let first = tempfile::tempdir().unwrap();
    let second = tempfile::tempdir().unwrap();
    let dir = home.path();
    initialize_global_locale(dir, || Some("fr".into())).unwrap();
    let store = SettingsStore::load(dir, Some(first.path()));
    let defaults = store.effective();
    assert_eq!(defaults.appearance.locale, "fr");
    assert!(defaults.general.power_save_mode && !defaults.editor.inlay.code_vision);
    assert_eq!(defaults.lite, Some(Default::default()));
    assert!(!store.file(SettingsScope::Project).unwrap().exists());
    // A profile created before the toolbar setting was introduced.
    store.set(SettingsScope::Global, "lite.markdownFormattingToolbar", json!(null)).unwrap();
    assert!(!store.reload().lite.unwrap().markdown_formatting_toolbar);
    store.set(SettingsScope::Global, "lite.markdownSyntaxReveal", json!(null)).unwrap();
    assert!(store.reload().lite.unwrap().markdown_syntax_reveal);
    store.set(SettingsScope::Global, "lite.markdownSyntaxReveal", json!(false)).unwrap();
    store.set(SettingsScope::Global, "lite.markdownFormattingToolbar", json!(true)).unwrap();
    store.set(SettingsScope::Global, "lite.notifications", json!(true)).unwrap();
    initialize_global_locale(dir, || panic!("existing profile")).unwrap();
    let policy = store.reload().lite.unwrap();
    assert!(policy.notifications);
    assert!(policy.markdown_formatting_toolbar);
    assert!(!policy.markdown_syntax_reveal);
    freeze_desktop_policy(dir);
    assert_eq!(store.reload().languages.typescript.version, "bundled");
    store.set(SettingsScope::Global, "languages.typescript.version", json!("auto")).unwrap();
    assert_eq!(store.reload().languages.typescript.version, "auto");
    let file = store.file(SettingsScope::Project).unwrap();
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, "[lite]\nbackgroundIndexing=true\nnotifications=false\nmarkdownFormattingToolbar=false\n")
        .unwrap();
    assert!(store.set(SettingsScope::Project, "lite.diagnostics", json!(true)).is_err());
    assert_eq!(store.reload().lite, Some(policy));
    for key in ["backgroundIndexing", "languageServers", "diagnostics"] {
        assert!(store.set(SettingsScope::Global, &format!("lite.{key}"), json!(true)).is_err());
        assert!(store.set(SettingsScope::Global, "lite", json!({(key): true})).is_err());
    }
    // Legacy opt-ins cannot revive services or hide unrelated preferences.
    let profile = dir.join("settings.toml");
    let old = "lite.languageServers=true\nlite.backgroundIndexing=true\nlite.diagnostics=true\n\
               lite.notifications=true\neditor.tabSize='wide'\n";
    std::fs::write(&profile, old).unwrap();
    assert_eq!(store.reload().lite, Some(policy));
    assert_eq!(std::fs::read_to_string(&profile).unwrap(), old);
    let saved = store.global_for_editing().lite.unwrap();
    assert!(saved.notifications && !saved.language_servers && !saved.background_indexing && !saved.diagnostics);
    assert_eq!(store.layer(SettingsScope::Global).lite, Some(saved));
    assert_eq!(store.for_project(second.path()).effective().lite, Some(policy));
    assert_eq!(store.reader().effective(second.path()).lite, Some(policy));
    assert_eq!(store.warnings()[0].invalid[0].path, ["editor", "tabSize"]);
    let layer = json!({"lite":policy});
    assert_eq!(settings_sync::clean("other", &layer), json!({}));
    let remote = [(settings_sync::file_name("other"), settings_sync::to_file(&layer))].into();
    assert_eq!(settings_sync::from_files(&remote, "other"), Some(json!({})));
}
