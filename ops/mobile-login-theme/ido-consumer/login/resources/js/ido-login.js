// Keep national phone numbers on screen. Only the submitted account identifier
// uses the identity store's canonical format; passwords and session fields stay
// under Keycloak's original form submission.
(() => {
  const form = document.getElementById("kc-form-login");
  const account = form?.querySelector('input[name="username"]');
  if (!form || !account) return;
  account.setAttribute("autocapitalize", "none");
  account.setAttribute("spellcheck", "false");
  if (document.getElementById("ido-account-help")) {
    const descriptions = new Set((account.getAttribute("aria-describedby") || "").split(/\s+/u).filter(Boolean));
    descriptions.add("ido-account-help");
    account.setAttribute("aria-describedby", [...descriptions].join(" "));
  }
  const phoneEnabled = form.dataset.idoPhoneLogin === "true";
  function nationalPhone(value) {
    if (!phoneEnabled) return null;
    const compact = value.trim().normalize("NFKC").replace(/[\s-]/gu, "");
    const match = /^(?:\+86|0086)?(1[3-9]\d{9})$/u.exec(compact);
    return match ? match[1] : null;
  }
  function displayAccount() {
    account.value = nationalPhone(account.value) ?? account.value.trim();
  }
  // Covers a canonical login_hint and the value returned after a rejected login.
  displayAccount();
  account.addEventListener("blur", displayAccount);
  form.addEventListener("formdata", (event) => {
    const value = account.value.trim();
    const phone = nationalPhone(value);
    event.formData.set("username", phone ? `+86${phone}` : value);
  });
})();
