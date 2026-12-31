import json
import os
import shutil
import tempfile
import time
import traceback
from pathlib import Path

os.environ["MOZ_REMOTE_ALLOW_SYSTEM_ACCESS"] = "1"

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

ROOT = Path(__file__).resolve().parents[2]
EXTENSION = ROOT / "adicity-firefox.zip"
PASSWORD = "Testpass123!"
WRONG_PASSWORD = "Wrongpass123!"
PRIVATE_KEY = "11" * 32 + "01"
ADDRESS_BOOK_ADDRESS = "ST3JEA5ZE0YC4MG00SNXG1JYBAHCH3HA1RKF4S49Y"
MAINNET_TOKEN = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token"
TESTNET_TOKEN = "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.sbtc-token::sbtc-token"
CUSTOM_TOKEN = "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.custom-token::custom-token"
CUSTOM_NFT = "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1.custom-nft::custom-nft"


def active(driver, view_id):
    return "active" in (driver.find_element(By.ID, view_id).get_attribute("class") or "")


def wait_text(driver, element_id, needle, timeout=45):
    end = time.time() + timeout
    while time.time() < end:
        try:
            text = driver.find_element(By.ID, element_id).text
            if needle in text:
                return text
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for {element_id!r} to contain {needle!r}")


def wait_dialog_open(driver, dialog_id, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if driver.find_element(By.ID, dialog_id).get_attribute("open") is not None:
                return
        except Exception:
            pass
        time.sleep(0.2)
    raise RuntimeError(f"{dialog_id} did not open")


def wait_download(directory, previous, timeout=25):
    end = time.time() + timeout
    while time.time() < end:
        current = set(directory.glob("adicity-vault-backup-*.json"))
        new_files = sorted(current - previous, key=lambda path: path.stat().st_mtime)
        if new_files:
            path = new_files[-1]
            if path.stat().st_size > 0:
                return path
        time.sleep(0.25)
    raise RuntimeError(f"Download did not appear in {directory}: {[p.name for p in directory.iterdir()]}")


def wait_toast_hidden(driver, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if "hidden" in (driver.find_element(By.ID, "toast").get_attribute("class") or ""):
                return
        except Exception:
            pass
        time.sleep(0.2)
    raise RuntimeError("toast did not hide")


def upload_file(driver, input_id, path):
    field = driver.find_element(By.ID, input_id)
    driver.execute_script("arguments[0].classList.remove('hidden');", field)
    field.send_keys(str(path))
    driver.execute_script("arguments[0].classList.add('hidden');", field)


def main():
    download_dir = Path(tempfile.mkdtemp(prefix="adicity-backup-downloads-"))
    shots_dir = os.environ.get("BACKUP_SMOKE_SHOTS")
    driver = None
    try:
        options = Options()
        firefox_binary = os.environ.get("FIREFOX_BINARY")
        if firefox_binary:
            options.binary_location = firefox_binary
        options.add_argument("-headless")
        options.add_argument("-width=420")
        options.add_argument("-height=760")
        options.set_preference("browser.download.folderList", 2)
        options.set_preference("browser.download.dir", str(download_dir))
        options.set_preference("browser.download.useDownloadDir", True)
        options.set_preference("browser.download.manager.showWhenStarting", False)
        options.set_preference("browser.download.alwaysOpenPanel", False)
        options.set_preference("browser.download.panel.shown", False)
        options.set_preference("browser.download.always_ask_before_handling_new_types", False)
        options.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json,application/octet-stream")
        geckodriver = os.environ.get("GECKODRIVER")
        service = Service(geckodriver) if geckodriver else None
        driver = webdriver.Firefox(options=options, service=service) if service else webdriver.Firefox(options=options)
        wait = WebDriverWait(driver, 90)
        driver.install_addon(str(EXTENSION), temporary=True)
        time.sleep(2)

        manifest = json.loads((ROOT / "manifest.firefox.json").read_text(encoding="utf-8"))
        extension_id = manifest["browser_specific_settings"]["gecko"]["id"]
        driver.set_context("chrome")
        host = None
        end = time.time() + 30
        while time.time() < end:
            host = driver.execute_script(
                "const p = WebExtensionPolicy.getByID(" + json.dumps(extension_id) + "); return p && p.mozExtensionHostname;"
            )
            if host:
                break
            time.sleep(0.3)
        if not host:
            raise RuntimeError("Unable to resolve the Firefox extension hostname")
        driver.execute_script(
            "gBrowser.selectedTab = gBrowser.addTab(arguments[0], {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});",
            f"moz-extension://{host}/popup.html",
        )
        time.sleep(1)
        driver.set_context("content")
        for handle in driver.window_handles:
            driver.switch_to.window(handle)
            if driver.current_url.startswith("moz-extension://"):
                break
        driver.set_window_size(400, 720)

        def shot(name):
            if not shots_dir:
                return
            Path(shots_dir).mkdir(parents=True, exist_ok=True)
            driver.save_screenshot(str(Path(shots_dir) / f"{name}.png"))

        wait.until(lambda d: active(d, "view-language"))
        driver.find_element(By.ID, "btn-language-en").click()
        wait.until(lambda d: active(d, "view-add-wallet"))
        if not driver.find_element(By.ID, "btn-open-backup-restore").is_displayed():
            raise AssertionError("fresh setup is missing the restore-from-backup entry")
        shot("setup-restore-entry")
        print("SETUP_RESTORE_ENTRY_OK", flush=True)

        driver.find_element(By.ID, "btn-generate-mnemonic").click()
        mnemonic_input = driver.find_element(By.ID, "add-wallet-mnemonic")
        wait.until(lambda d: len(mnemonic_input.get_attribute("value").split()) >= 12)
        mnemonic = mnemonic_input.get_attribute("value")
        wait.until(EC.visibility_of_element_located((By.ID, "add-saved-mnemonic-row")))
        driver.find_element(By.ID, "add-saved-mnemonic").click()
        Select(driver.find_element(By.ID, "add-wallet-network")).select_by_value("testnet")
        driver.find_element(By.ID, "add-wallet-name").send_keys("Backup Smoke Wallet")
        driver.find_element(By.ID, "add-password").send_keys(PASSWORD)
        driver.find_element(By.ID, "add-password-confirm").send_keys(PASSWORD)
        driver.find_element(By.ID, "btn-add-wallet-submit").click()
        wait.until(lambda d: active(d, "view-dashboard"))
        time.sleep(0.5)

        driver.find_element(By.ID, "btn-open-accounts").click()
        wait.until(lambda d: active(d, "view-accounts"))
        driver.find_element(By.ID, "btn-open-add").click()
        wait.until(lambda d: active(d, "view-add-wallet"))
        if driver.find_element(By.ID, "btn-open-backup-restore").is_displayed():
            raise AssertionError("restore link should be hidden when adding another account")
        driver.find_element(By.CSS_SELECTOR, '#add-secret-type [data-secret-type="private"]').click()
        wait.until(EC.visibility_of_element_located((By.ID, "add-private-group")))
        driver.find_element(By.ID, "add-wallet-private-key").send_keys(PRIVATE_KEY)
        Select(driver.find_element(By.ID, "add-wallet-network")).select_by_value("testnet")
        driver.find_element(By.ID, "add-wallet-name").send_keys("Imported Key")
        driver.find_element(By.ID, "btn-add-wallet-submit").click()
        wait_dialog_open(driver, "vault-password-dialog")
        driver.find_element(By.ID, "vault-password-input").send_keys(PASSWORD)
        driver.find_element(By.CSS_SELECTOR, '#vault-password-dialog button[type="submit"]').click()
        wait.until(lambda d: active(d, "view-accounts"))
        wait.until(lambda d: "Imported Key" in d.find_element(By.ID, "view-accounts").text)
        driver.find_element(By.ID, "btn-accounts-back").click()
        wait.until(lambda d: active(d, "view-dashboard"))

        injected = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.set({
              "adicity.tokens": {mainnet: [arguments[0]], testnet: [arguments[1], arguments[2]]},
              "adicity.nftcollections": {mainnet: [], testnet: [arguments[3]]}
            }, function () {
              const error = chrome.runtime.lastError;
              done(error ? error.message : "ok");
            });
            """,
            MAINNET_TOKEN,
            TESTNET_TOKEN,
            CUSTOM_TOKEN,
            CUSTOM_NFT,
        )
        if injected != "ok":
            raise RuntimeError(f"storage injection failed: {injected!r}")

        driver.find_element(By.ID, "btn-open-settings").click()
        wait.until(lambda d: active(d, "view-settings"))
        titles = driver.execute_script(
            "return Array.from(document.querySelectorAll('#view-settings .settings-section-title')).map(function (el) { return el.textContent.trim(); });"
        )
        if titles != ["General", "Security", "Wallet", "Network", "Advanced"]:
            raise AssertionError(f"unexpected settings section order: {titles!r}")
        backup_section = driver.execute_script(
            "const card = document.getElementById('backup-card'); return card.closest('.settings-section').querySelector('.settings-section-title').textContent.trim();"
        )
        if backup_section != "Security":
            raise AssertionError(f"backup card is not grouped under Security: {backup_section!r}")
        print("SETTINGS_GROUPING_OK", flush=True)
        driver.find_element(By.CSS_SELECTOR, '#view-settings [data-set-theme="light"]').click()
        Select(driver.find_element(By.ID, "settings-autolock")).select_by_value("30")
        wait_toast_hidden(driver)
        shot("settings-top")
        driver.execute_script(
            "const scroll = document.querySelector('#view-settings .view-scroll'); const section = document.getElementById('address-book-card').closest('.settings-section'); scroll.scrollTop += section.getBoundingClientRect().top - scroll.getBoundingClientRect().top;"
        )
        time.sleep(0.2)
        shot("settings-mid")
        driver.execute_script(
            "const scroll = document.querySelector('#view-settings .view-scroll'); scroll.scrollTop = scroll.scrollHeight;"
        )
        time.sleep(0.2)
        shot("settings-bottom")
        driver.execute_script("document.querySelector('#view-settings .view-scroll').scrollTop = 0;")
        driver.find_element(By.ID, "btn-open-address-book").click()
        wait.until(lambda d: active(d, "view-address-book"))
        driver.find_element(By.ID, "address-book-name").send_keys("Treasury")
        driver.find_element(By.ID, "address-book-address").send_keys(ADDRESS_BOOK_ADDRESS)
        driver.find_element(By.ID, "btn-address-book-save").click()
        wait.until(lambda d: "Treasury" in d.find_element(By.ID, "view-address-book").text)
        driver.find_element(By.ID, "btn-address-book-back").click()
        wait.until(lambda d: active(d, "view-settings"))
        driver.find_element(By.ID, "btn-open-backup").click()
        wait.until(lambda d: active(d, "view-backup"))
        wait_text(driver, "backup-view-title", "Backup & restore")

        if "hidden" in (driver.find_element(By.ID, "backup-export-section").get_attribute("class") or ""):
            raise AssertionError("export section is hidden while a vault exists")
        for section_id in ("backup-import-heading", "backup-import-title"):
            if "hidden" in (driver.find_element(By.ID, section_id).get_attribute("class") or ""):
                raise AssertionError(f"{section_id} should be visible while a vault exists")
        export_classes = driver.find_element(By.ID, "btn-export-backup").get_attribute("class") or ""
        import_classes = driver.find_element(By.ID, "btn-import-backup").get_attribute("class") or ""
        if "btn-secondary" not in export_classes or "btn-primary" in export_classes:
            raise AssertionError(f"export button should be secondary with an existing vault: {export_classes!r}")
        if "btn-secondary" not in import_classes or "btn-primary" in import_classes:
            raise AssertionError(f"import button should be secondary with an existing vault: {import_classes!r}")
        for checkbox_id in ("backup-include-settings", "backup-include-address-book", "backup-include-assets"):
            if driver.find_element(By.ID, checkbox_id).is_selected():
                raise AssertionError(f"{checkbox_id} should start unchecked")
        driver.find_element(By.ID, "btn-export-backup").click()
        vault_only_path = wait_download(download_dir, set())
        vault_only = json.loads(vault_only_path.read_text(encoding="utf-8"))
        if "appData" in vault_only:
            raise AssertionError("vault-only export unexpectedly includes appData")
        if vault_only.get("format") != "adicity-vault-backup" or vault_only.get("formatVersion") != 1:
            raise AssertionError("unexpected backup envelope")
        vault_only_text = vault_only_path.read_text(encoding="utf-8")
        for secret in (PASSWORD, mnemonic, PRIVATE_KEY, "Backup Smoke Wallet", "Treasury"):
            if secret in vault_only_text:
                raise AssertionError(f"vault-only backup leaked plaintext data: {secret!r}")
        vault_only_path.rename(download_dir / "vault-only-check.json")
        print("VAULT_ONLY_EXPORT_OK", flush=True)

        wait_toast_hidden(driver)
        driver.find_element(By.ID, "backup-include-settings").click()
        driver.find_element(By.ID, "backup-include-address-book").click()
        driver.find_element(By.ID, "backup-include-assets").click()
        shot("backup-export-options")
        previous = set(download_dir.glob("adicity-vault-backup-*.json"))
        driver.find_element(By.ID, "btn-export-backup").click()
        full_backup_path = wait_download(download_dir, previous)
        full_backup_text = full_backup_path.read_text(encoding="utf-8")
        full_backup = json.loads(full_backup_text)
        app_data = full_backup.get("appData", {})
        if sorted(app_data) != ["addressBook", "assets", "settings"]:
            raise AssertionError(f"unexpected appData sections: {sorted(app_data)}")
        if app_data["settings"]["theme"] != "light" or app_data["settings"]["autoLockMinutes"] != 30:
            raise AssertionError(f"unexpected exported settings: {app_data['settings']}")
        if not any(entry["name"] == "Treasury" for entry in app_data["addressBook"]["entries"]):
            raise AssertionError("exported address book is missing Treasury")
        if CUSTOM_TOKEN not in app_data["assets"]["tokens"]["testnet"] or CUSTOM_NFT not in app_data["assets"]["collectibles"]["testnet"]:
            raise AssertionError("exported asset lists are incomplete")
        for secret in (PASSWORD, mnemonic, PRIVATE_KEY):
            if secret in full_backup_text:
                raise AssertionError(f"full backup leaked plaintext secret: {secret!r}")
        print("FULL_EXPORT_OK", flush=True)

        wait_toast_hidden(driver)
        upload_file(driver, "backup-import-file", full_backup_path)
        wait_dialog_open(driver, "backup-import-dialog")
        wait_text(driver, "backup-import-warning", "replace your current vault")
        if driver.find_element(By.ID, "backup-import-confirm").text.strip() != "Replace vault":
            raise AssertionError("existing-vault import does not label the confirm action as replacement")
        shot("backup-replace-dialog")
        driver.find_element(By.ID, "backup-import-cancel").click()
        driver.find_element(By.ID, "btn-backup-back").click()
        wait.until(lambda d: active(d, "view-settings"))
        print("REPLACE_WARNING_OK", flush=True)

        cleared = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.clear(function () {
              chrome.storage.session.clear(function () {
                localStorage.clear();
                sessionStorage.clear();
                done("ok");
              });
            });
            """
        )
        if cleared != "ok":
            raise RuntimeError(f"storage clear failed: {cleared!r}")
        driver.refresh()
        wait.until(lambda d: active(d, "view-language"))
        driver.find_element(By.ID, "btn-language-en").click()
        wait.until(lambda d: active(d, "view-add-wallet"))
        driver.find_element(By.ID, "btn-open-backup-restore").click()
        wait.until(lambda d: active(d, "view-backup"))
        wait_text(driver, "backup-view-title", "Restore from backup")
        if "hidden" not in (driver.find_element(By.ID, "backup-export-section").get_attribute("class") or ""):
            raise AssertionError("export section should be hidden on a fresh install")
        for section_id in ("backup-import-heading", "backup-import-title"):
            if "hidden" not in (driver.find_element(By.ID, section_id).get_attribute("class") or ""):
                raise AssertionError(f"{section_id} should be hidden in the restore-only view")
        import_classes = driver.find_element(By.ID, "btn-import-backup").get_attribute("class") or ""
        if "btn-primary" not in import_classes or "btn-secondary" in import_classes:
            raise AssertionError(f"restore-only import button should be primary: {import_classes!r}")
        shot("backup-restore-only")
        print("RESTORE_ONLY_VIEW_OK", flush=True)

        invalid_file = download_dir / "invalid-backup.json"
        invalid_file.write_text("{}", encoding="utf-8")
        upload_file(driver, "backup-import-file", invalid_file)
        wait_text(driver, "backup-import-error", "Not an Adicity backup file")
        print("INVALID_FILE_OK", flush=True)

        upload_file(driver, "backup-import-file", full_backup_path)
        wait_dialog_open(driver, "backup-import-dialog")
        wait_text(driver, "backup-import-summary", "Includes: Encrypted vault, Settings, Address book, Tokens and collectibles.")
        if "hidden" not in (driver.find_element(By.ID, "backup-import-warning").get_attribute("class") or ""):
            raise AssertionError("fresh-install import should not warn about replacing a vault")
        if driver.find_element(By.ID, "backup-import-confirm").text.strip() != "Restore vault":
            raise AssertionError("fresh-install import should use Restore vault")
        shot("backup-import-dialog")
        driver.find_element(By.ID, "backup-import-password").send_keys(WRONG_PASSWORD)
        driver.find_element(By.ID, "backup-import-confirm").click()
        wait_text(driver, "backup-import-dialog-error", "Incorrect password")
        if driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.get("adicity.vault", function (items) { done(items["adicity.vault"] || null); });
            """
        ) is not None:
            raise AssertionError("wrong password wrote a vault")
        print("WRONG_PASSWORD_OK", flush=True)

        password_input = driver.find_element(By.ID, "backup-import-password")
        password_input.clear()
        password_input.send_keys(PASSWORD)
        driver.find_element(By.ID, "backup-import-confirm").click()
        wait.until(lambda d: active(d, "view-dashboard"))
        if "Backup restored" not in driver.find_element(By.ID, "toast").text:
            wait_text(driver, "toast", "Backup restored", timeout=5)
        print("RESTORE_OK", flush=True)
        shot("backup-restored-dashboard")

        if "Imported Key" not in driver.find_element(By.CLASS_NAME, "top-bar").text:
            raise AssertionError("restored active account differs")
        theme = driver.execute_script("return document.documentElement.dataset.theme")
        stored_theme = driver.execute_script("return localStorage.getItem('adicity.theme')")
        if theme != "light" or stored_theme != "light":
            raise AssertionError(f"theme was not restored: {theme!r} / {stored_theme!r}")
        restored_vault = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.get("adicity.vault", function (items) { done(items["adicity.vault"] || null); });
            """
        )
        if restored_vault != full_backup["vault"]:
            raise AssertionError("restored encrypted vault does not match the backup")
        restored_address_book = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.get("adicity.addressBook", function (items) { done(items["adicity.addressBook"] || null); });
            """
        )
        if restored_address_book != app_data["addressBook"]["entries"]:
            raise AssertionError(f"address book differs after restore: {restored_address_book!r}")
        restored_assets = driver.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            chrome.storage.local.get(["adicity.tokens", "adicity.nftcollections"], function (items) {
              done({tokens: items["adicity.tokens"], collectibles: items["adicity.nftcollections"]});
            });
            """
        )
        if restored_assets != app_data["assets"]:
            raise AssertionError(f"asset lists differ after restore: {restored_assets!r}")

        driver.find_element(By.ID, "btn-open-settings").click()
        wait.until(lambda d: active(d, "view-settings"))
        if driver.find_element(By.ID, "settings-autolock").get_attribute("value") != "30":
            raise AssertionError("auto-lock setting was not restored")
        driver.find_element(By.ID, "btn-open-address-book").click()
        wait.until(lambda d: active(d, "view-address-book"))
        wait.until(lambda d: "Treasury" in d.find_element(By.ID, "view-address-book").text)
        driver.find_element(By.ID, "btn-address-book-back").click()
        wait.until(lambda d: active(d, "view-settings"))
        driver.find_element(By.ID, "btn-settings-back").click()
        wait.until(lambda d: active(d, "view-dashboard"))
        driver.find_element(By.ID, "btn-open-accounts").click()
        wait.until(lambda d: active(d, "view-accounts"))
        accounts_text = driver.find_element(By.ID, "view-accounts").text
        if "Backup Smoke Wallet" not in accounts_text or "Imported Key" not in accounts_text:
            raise AssertionError("restored accounts are incomplete")
        driver.find_element(By.ID, "btn-accounts-back").click()
        wait.until(lambda d: active(d, "view-dashboard"))
        shot("backup-restored-settings-check")
        print("RESTORE_VERIFICATION_OK", flush=True)
        print("BACKUP_SMOKE_OK", flush=True)
    except Exception:
        if driver is not None:
            try:
                driver.save_screenshot(str(ROOT / "tests" / "browser" / "failure.png"))
            except Exception:
                pass
        traceback.print_exc()
        raise
    finally:
        if driver is not None:
            try:
                driver.quit()
            except Exception:
                pass
        shutil.rmtree(download_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
