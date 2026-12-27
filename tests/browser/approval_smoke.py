import json
import os
import threading
import time
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ["MOZ_REMOTE_ALLOW_SYSTEM_ACCESS"] = "1"

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

ROOT = Path(__file__).resolve().parents[2]
PAGE_DIR = Path(__file__).resolve().parent
EXTENSION = ROOT / "adicity-firefox.zip"
PASSWORD = "Testpass123!"
WRONG_PASSWORD = "Wrongpass123!"


class PageHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PAGE_DIR), **kwargs)

    def log_message(self, format, *args):
        pass


def active(driver, view_id):
    return "active" in (driver.find_element(By.ID, view_id).get_attribute("class") or "")


def wait_text(driver, element_id, needle, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        try:
            text = driver.find_element(By.ID, element_id).text
            if needle in text:
                return text
        except Exception:
            pass
        time.sleep(0.3)
    raise RuntimeError(f"Timed out waiting for {element_id!r} to contain {needle!r}")


def wait_settings_title(driver, expected, timeout=40):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if active(driver, "view-settings"):
                card = driver.find_element(By.ID, "metadata-cache-card")
                if card.find_element(By.CSS_SELECTOR, ".settings-title").text.strip() == expected:
                    return
        except Exception:
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for settings view in {expected!r}")


def find_approval(driver, timeout=50):
    end = time.time() + timeout
    while time.time() < end:
        for handle in list(driver.window_handles):
            try:
                driver.switch_to.window(handle)
                if "approval.html" in driver.current_url:
                    return handle
            except Exception:
                pass
        time.sleep(0.3)
    raise RuntimeError("Approval window did not open")


def wait_closed(driver, handle, timeout=45):
    end = time.time() + timeout
    while time.time() < end:
        if handle not in driver.window_handles:
            return True
        time.sleep(0.3)
    raise RuntimeError("Approval window did not close")


def wait_approve_enabled(driver, timeout=50):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if driver.find_element(By.ID, "approve").is_enabled():
                return
        except Exception:
            pass
        time.sleep(0.3)
    raise RuntimeError("Approval button did not become enabled")


def start_request(driver, method, params):
    driver.execute_script(
        """
        window.__adicitySmokeResult = undefined;
        window.AdicityProvider.request(arguments[0], arguments[1]).then(
          (value) => {
            window.__adicitySmokeResult = {
              ok: true,
              value: value && value.result !== undefined ? value.result : value,
            };
          },
          (error) => {
            window.__adicitySmokeResult = {
              ok: false,
              errorCode: error && typeof error === "object" ? error.code : undefined,
              error: String((error && error.message) || error),
            };
          }
        );
        """,
        method,
        params,
    )


def wait_result(driver):
    end = time.time() + 50
    while time.time() < end:
        result = driver.execute_script("return window.__adicitySmokeResult")
        if result is not None:
            return result
        time.sleep(0.2)
    raise RuntimeError("Provider request did not settle")


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), PageHandler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    page_url = f"http://127.0.0.1:{server.server_address[1]}/page.html"
    driver = None
    try:
        options = Options()
        firefox_binary = os.environ.get("FIREFOX_BINARY")
        if firefox_binary:
            options.binary_location = firefox_binary
        options.add_argument("-headless")
        options.add_argument("-width=420")
        options.add_argument("-height=760")
        geckodriver = os.environ.get("GECKODRIVER")
        service = Service(geckodriver) if geckodriver else None
        driver = (
            webdriver.Firefox(options=options, service=service)
            if service
            else webdriver.Firefox(options=options)
        )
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
        wait.until(lambda d: active(d, "view-language"))
        driver.find_element(By.ID, "btn-language-en").click()
        wait.until(EC.visibility_of_element_located((By.ID, "add-wallet-mnemonic")))
        driver.find_element(By.ID, "btn-generate-mnemonic").click()
        wait.until(
            lambda d: len(d.find_element(By.ID, "add-wallet-mnemonic").get_attribute("value").split()) >= 12
        )
        wait.until(EC.visibility_of_element_located((By.ID, "add-saved-mnemonic-row")))
        driver.find_element(By.ID, "add-saved-mnemonic").click()
        Select(driver.find_element(By.ID, "add-wallet-network")).select_by_value("testnet")
        driver.find_element(By.ID, "add-wallet-name").send_keys("Smoke Wallet")
        driver.find_element(By.ID, "add-password").send_keys(PASSWORD)
        driver.find_element(By.ID, "add-password-confirm").send_keys(PASSWORD)
        driver.find_element(By.ID, "btn-add-wallet-submit").click()
        wait.until(lambda d: active(d, "view-dashboard"))
        time.sleep(1)

        driver.find_element(By.ID, "btn-open-settings").click()
        wait.until(lambda d: active(d, "view-settings"))
        for card_id, title in (
            ("metadata-cache-card", "Metadata cache"),
            ("image-cache-card", "Image cache"),
            ("contract-cache-card", "Contract cache"),
        ):
            card = driver.find_element(By.ID, card_id)
            if card.find_element(By.CSS_SELECTOR, ".settings-title").text.strip() != title:
                raise AssertionError(f"{card_id} title does not name the cache")
            if not card.find_element(By.CSS_SELECTOR, ".settings-desc").text.startswith("Size:"):
                raise AssertionError(f"{card_id} does not show its size separately")
            clear_button = card.find_element(By.CSS_SELECTOR, "button")
            if clear_button.get_attribute("aria-label") != f"Clear {title.lower()}":
                raise AssertionError(f"{card_id} clear button does not name the cache")
        print("SETTINGS_CACHE_LABELS_OK", flush=True)

        driver.find_element(By.CSS_SELECTOR, '#view-settings [data-set-lang="zh"]').click()
        wait_settings_title(driver, "元數據緩存")
        print("LANGUAGE_SETTINGS_VIEW_OK", flush=True)
        driver.find_element(By.CSS_SELECTOR, '#view-settings [data-set-lang="en"]').click()
        wait_settings_title(driver, "Metadata cache")

        driver.find_element(By.ID, "btn-settings-back").click()
        wait.until(lambda d: active(d, "view-dashboard"))

        driver.switch_to.new_window("tab")
        page_handle = driver.current_window_handle
        driver.get(page_url)
        wait.until(
            lambda d: d.execute_script("return Boolean(window.AdicityProvider && window.AdicityProvider.request)")
        )

        start_request(driver, "stx_signMessage", {"message": "smoke", "network": "testnet"})
        result = wait_result(driver)
        if result.get("ok") or result.get("errorCode") != 4100:
            raise AssertionError(f"unconnected signMessage was not unauthorized: {result}")
        print("UNAUTHORIZED_OK", flush=True)

        start_request(driver, "getAddresses", {})
        approval = find_approval(driver)
        wait.until(EC.presence_of_element_located((By.ID, "approve")))
        wait_approve_enabled(driver)
        driver.find_element(By.ID, "approve").click()
        wait_closed(driver, approval)
        driver.switch_to.window(page_handle)
        result = wait_result(driver)
        if not result.get("ok"):
            raise AssertionError(f"getAddresses failed: {result}")
        addresses = result["value"].get("addresses", [])
        if not addresses or not str(addresses[0].get("address", "")).startswith("ST"):
            raise AssertionError(f"unexpected addresses: {addresses}")
        print("CONNECT_OK", flush=True)

        start_request(driver, "stx_transferStx", {"recipient": "not-an-address", "amount": "1", "network": "testnet"})
        result = wait_result(driver)
        if result.get("ok") or result.get("errorCode") != -32602:
            raise AssertionError(f"invalid request did not report invalid params: {result}")
        print("INVALID_PARAMS_OK", flush=True)

        start_request(driver, "stx_notARealMethod", {})
        result = wait_result(driver)
        if result.get("ok") or result.get("errorCode") != -32601:
            raise AssertionError(f"unknown method did not report method not found: {result}")
        print("METHOD_NOT_FOUND_OK", flush=True)

        start_request(driver, "stx_signMessage", {"message": "wrong-password", "network": "testnet"})
        approval = find_approval(driver)
        wait.until(EC.presence_of_element_located((By.ID, "approve")))
        wait_text(driver, "preview", "Sign message")
        wait_approve_enabled(driver)
        driver.find_element(By.ID, "approval-password").send_keys(WRONG_PASSWORD)
        driver.find_element(By.ID, "approve").click()
        wait_text(driver, "error", "Incorrect password")
        if approval not in driver.window_handles:
            raise AssertionError("approval window closed after a wrong password")
        driver.find_element(By.ID, "reject").click()
        wait_closed(driver, approval)
        driver.switch_to.window(page_handle)
        result = wait_result(driver)
        if result.get("ok") or result.get("errorCode") != 4001:
            raise AssertionError(f"wrong-password request did not settle as rejection: {result}")
        print("WRONG_PASSWORD_OK", flush=True)

        start_request(driver, "stx_signMessage", {"message": "smoke", "network": "testnet"})
        approval = find_approval(driver)
        wait.until(EC.presence_of_element_located((By.ID, "approve")))
        wait_text(driver, "preview", "Sign message")
        wait_approve_enabled(driver)
        driver.find_element(By.ID, "approval-password").send_keys(PASSWORD)
        driver.find_element(By.ID, "approve").click()
        wait_closed(driver, approval)
        driver.switch_to.window(page_handle)
        result = wait_result(driver)
        if not result.get("ok") or not result["value"].get("signature"):
            raise AssertionError(f"signMessage failed: {result}")
        print("QUOTE_SIGN_OK", flush=True)

        start_request(driver, "stx_signHash", {"hash": "11" * 32, "network": "testnet"})
        approval = find_approval(driver)
        wait.until(EC.presence_of_element_located((By.ID, "approve")))
        wait_text(driver, "preview", "Sign hash")
        wait_approve_enabled(driver)
        if "Blind signing" not in driver.find_element(By.TAG_NAME, "body").text:
            raise AssertionError("signHash preview is missing the blind-signing warning")
        driver.find_element(By.ID, "reject").click()
        wait_closed(driver, approval)
        print("BLIND_SIGN_WARNING_OK", flush=True)
        driver.switch_to.window(page_handle)
        result = wait_result(driver)
        if result.get("ok") or result.get("errorCode") != 4001:
            raise AssertionError(f"rejected request did not report user rejection: {result}")
        print("USER_REJECTION_OK", flush=True)
        print("APPROVAL_SMOKE_OK", flush=True)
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
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
