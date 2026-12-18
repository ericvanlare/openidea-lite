import { useId, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useEditorPrefs } from "@/platform/editorSettings";
import { useTx } from "@/platform/i18n";
import { BarButton, Dialog, Icon, Input, Menu } from "@/ui";
import { usePdfTabs, zoomItems } from "./actions";
import type { View } from "./reader";
import styles from "./PdfViewer.module.css";

export function PdfTabActions({ tabId }: { tabId: string }) {
  const view = usePdfTabs((s) => s.tabs[tabId]?.view);
  const placement = useEditorPrefs().tabs.placement;
  const tx = useTx();
  if (!view || view.width < 210 || placement === "left" || placement === "right") return null;
  return (
    <div className={styles.controls} role="group" aria-label={tx("PDF viewer")}>
      {view.pages > 1 && (
        <BarButton
          tooltip="Go to Page…"
          aria-label={tx`Page ${view.page} of ${view.pages}`}
          aria-haspopup="dialog"
          onClick={() => void executeAction("pdf.goToPage", tabId)}
        >
          {view.page} / {view.pages}
        </BarButton>
      )}
      {(view.width >= 395 || view.pages === 1) && <ZoomMenu tabId={tabId} view={view} />}
    </div>
  );
}

function ZoomMenu({ tabId, view }: { tabId: string; view: View }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const tx = useTx();
  const scale = Math.round(view.scale * 100);
  const label = view.fit ? tx("Fit to Width") : `${scale}%`;
  return (
    <>
      <BarButton
        ref={anchor}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tx`Zoom: ${label}`}
        tooltip={tx`Zoom (${scale}%)`}
        onClick={() => setOpen(!open)}
      >
        {label}
        <Icon name="chevron-down" size={12} />
      </BarButton>
      <Menu
        open={open}
        anchor={anchor}
        placement="bottom-end"
        items={zoomItems(tabId, view)}
        onClose={() => setOpen(false)}
        aria-label={tx("Zoom")}
      />
    </>
  );
}

export function PageDialog({ page, pages, close }: { page: number; pages: number; close: (page?: number) => void }) {
  const tx = useTx();
  const id = useId();
  const [value, setValue] = useState(String(page));
  const number = Number(value);
  const valid = /^\d+$/.test(value.trim()) && number >= 1 && number <= pages;
  const submit = () => {
    if (valid) close(number);
  };
  return (
    <Dialog
      open
      title="Go to Page"
      width={340}
      onClose={() => close()}
      buttons={[
        { label: "OK", role: "default", disabled: !valid, onClick: submit },
        { label: "Cancel", role: "cancel" },
      ]}
    >
      <form
        className={styles.pageForm}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor={id}>{tx`Page (1–${pages})`}</label>
        <Input
          id={id}
          inputMode="numeric"
          data-autofocus=""
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
          invalid={!!value && !valid}
        />
      </form>
    </Dialog>
  );
}
