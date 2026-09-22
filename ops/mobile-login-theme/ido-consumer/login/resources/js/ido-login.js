// Normalize only the store account identifier. Passwords and authorization
// session fields stay under Keycloak's original form submission.
(() => {
  const form = document.getElementById("kc-form-login");
  const account = form?.querySelector('input[name="username"]');
  if (!form || !account) return;
  account.setAttribute("autocapitalize", "none");
  account.setAttribute("spellcheck", "false");
  form.addEventListener("submit", () => {
    const value = account.value.trim();
    account.value = form.dataset.idoPhoneLogin === "true" && /^1[3-9]\d{9}$/.test(value)
      ? `+86${value}` : value;
  });
})();
