import * as adicityWallet from "../wallet";
import { BACKUP_RESTORED_KEY } from "../constants";
import { VAULT_BACKUP_MAX_BYTES } from "../vault-backup";
import { tr } from "../i18n";
import { exportBackup, prepareBackupImport, restoreBackup, type BackupDataSection, type PreparedBackup } from "./backup";
import { $ } from "./dom";
import { errorMessage, setButtonBusy, showError, showToast, showView } from "./ui";

let backupReturnView = "view-settings";
let pendingImport: { prepared: PreparedBackup; replaceExisting: boolean } | null = null;
let importRunning = false;

function sectionLabel(section: BackupDataSection): string {
  if (section === "settings") return tr("Settings");
  if (section === "addressBook") return tr("Address book");
  return tr("Tokens and collectibles");
}

function downloadBackup(filename: string, json: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function configureBackupView(hasVault: boolean): void {
  const restoreOnly = !hasVault;
  $("backup-export-section").classList.toggle("hidden", restoreOnly);
  $("backup-import-heading").classList.toggle("hidden", restoreOnly);
  $("backup-import-title").classList.toggle("hidden", restoreOnly);
  $("backup-view-title").textContent = tr(restoreOnly ? "Restore from backup" : "Backup & restore");
  const importButton = $("btn-import-backup");
  importButton.classList.toggle("btn-primary", restoreOnly);
  importButton.classList.toggle("btn-secondary", !restoreOnly);
}

async function openBackupView(returnViewId?: string): Promise<void> {
  const activeView = document.querySelector<HTMLElement>(".view.active")?.id || "view-settings";
  backupReturnView = returnViewId || activeView;
  showError("backup-export-error", "");
  showError("backup-import-error", "");
  $("backup-import-file").value = "";
  $("backup-include-settings").checked = false;
  $("backup-include-address-book").checked = false;
  $("backup-include-assets").checked = false;
  const hasVault = await adicityWallet.hasVault();
  configureBackupView(hasVault);
  showView("view-backup");
}

function openImportDialog(fileName: string, prepared: PreparedBackup, replaceExisting: boolean): void {
  const dialog = $("backup-import-dialog");
  if (!dialog || dialog.open) return;
  const date = prepared.createdAt.slice(0, 10);
  const items = [tr("Encrypted vault"), ...prepared.sections.map(sectionLabel)].join(", ");
  $("backup-import-file-name").textContent = fileName;
  $("backup-import-summary").textContent = tr("Backup created {date}. Includes: {items}.", { date, items });
  const warning = $("backup-import-warning");
  warning.textContent = replaceExisting ? tr("This will replace your current vault.") : "";
  warning.classList.toggle("hidden", !replaceExisting);
  $("backup-import-password").value = "";
  showError("backup-import-dialog-error", "");
  $("backup-import-confirm").textContent = tr(replaceExisting ? "Replace vault" : "Restore vault");
  dialog.showModal();
  $("backup-import-password").focus();
}

export function bindBackupEvents(): void {
  $("btn-open-backup").addEventListener("click", () => void openBackupView("view-settings"));
  $("btn-open-backup-restore").addEventListener("click", () => void openBackupView("view-add-wallet"));
  $("btn-backup-back").addEventListener("click", () => showView(backupReturnView));

  $("btn-export-backup").addEventListener("click", () => void exportBackupAndDownload());

  $("btn-import-backup").addEventListener("click", () => {
    showError("backup-import-error", "");
    const input = $("backup-import-file");
    input.value = "";
    input.click();
  });

  $("backup-import-file").addEventListener("change", () => void readSelectedBackup());

  const dialog = $("backup-import-dialog");
  $("backup-import-cancel").addEventListener("click", () => {
    if (!importRunning) dialog.close("cancel");
  });
  dialog.addEventListener("cancel", (event) => {
    if (importRunning) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    pendingImport = null;
    importRunning = false;
    $("backup-import-password").value = "";
    $("backup-import-cancel").disabled = false;
    setButtonBusy($("backup-import-confirm"), false);
    showError("backup-import-dialog-error", "");
  });
  $("backup-import-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void submitBackupImport();
  });
}

async function exportBackupAndDownload(): Promise<void> {
  showError("backup-export-error", "");
  const button = $("btn-export-backup");
  setButtonBusy(button, true);
  try {
    const selection = {
      settings: $("backup-include-settings").checked,
      addressBook: $("backup-include-address-book").checked,
      assets: $("backup-include-assets").checked,
    };
    const appVersion = browser.runtime?.getManifest?.().version || "";
    const { filename, json } = await exportBackup(selection, appVersion);
    downloadBackup(filename, json);
    showToast(tr("Backup exported"));
  } catch (err) {
    showError("backup-export-error", errorMessage(err) || tr("Unable to export backup"));
  } finally {
    setButtonBusy(button, false);
  }
}

async function readSelectedBackup(): Promise<void> {
  const input = $("backup-import-file");
  const file = input.files?.[0];
  if (!file) return;
  showError("backup-import-error", "");
  const button = $("btn-import-backup");
  setButtonBusy(button, true);
  try {
    if (file.size > VAULT_BACKUP_MAX_BYTES) throw new Error("Backup file is too large");
    const prepared = await prepareBackupImport(await file.text());
    const replaceExisting = await adicityWallet.hasVault();
    pendingImport = { prepared, replaceExisting };
    openImportDialog(file.name, prepared, replaceExisting);
  } catch (err) {
    showError("backup-import-error", errorMessage(err) || tr("Invalid backup file"));
  } finally {
    input.value = "";
    setButtonBusy(button, false);
  }
}

async function submitBackupImport(): Promise<void> {
  if (!pendingImport || importRunning) return;
  const password = $("backup-import-password").value;
  if (!password) {
    showError("backup-import-dialog-error", tr("Enter password"));
    return;
  }
  showError("backup-import-dialog-error", "");
  importRunning = true;
  const confirmButton = $("backup-import-confirm");
  const cancelButton = $("backup-import-cancel");
  const dialog = $("backup-import-dialog");
  setButtonBusy(confirmButton, true);
  cancelButton.disabled = true;
  try {
    await restoreBackup(pendingImport.prepared, password, { replaceExisting: pendingImport.replaceExisting });
    try {
      sessionStorage.setItem(BACKUP_RESTORED_KEY, "1");
    } catch {
      // The restored vault still loads if the one-time notice cannot be stored.
    }
    dialog.close("confirm");
    location.reload();
  } catch (err) {
    importRunning = false;
    setButtonBusy(confirmButton, false);
    cancelButton.disabled = false;
    showError("backup-import-dialog-error", errorMessage(err) || tr("Unable to import backup"));
  }
}
