<#-- Adapted from Keycloak 26.7.0 keycloak.v2/login/login.ftl (Apache-2.0).
     Keep the upstream form macros and authorization-session action unchanged. -->
<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<#import "social-providers.ftl" as identityProviders>
<#import "passkeys.ftl" as passkeys>
<#assign storeLogin = realm.name == "ido-store">
<#assign platformLogin = realm.name == "ido-platform">
<#assign phoneLogin = storeLogin || platformLogin || realm.name?starts_with("ido-candidate-")>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('username','password') displayInfo=realm.password && realm.registrationAllowed && !registrationDisabled??; section>
  <#if section = "header">
    <span class="ido-login-heading"><#if storeLogin>${msg("idoStoreTitle")}<#elseif platformLogin>${msg("idoPlatformTitle")}<#else>${msg("loginAccountTitle")}</#if></span>
    <span class="ido-login-description"><#if storeLogin>${msg("idoStoreDescription")}<#elseif platformLogin>${msg("idoPlatformDescription")}<#else>${msg("idoAccountDescription")}</#if></span>
  <#elseif section = "form">
    <div id="kc-form"><div id="kc-form-wrapper">
      <#if realm.password>
        <form id="kc-form-login" class="${properties.kcFormClass!}" data-ido-phone-login="${phoneLogin?c}" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post" novalidate="novalidate">
          <#if !usernameHidden??>
            <#assign label><#if phoneLogin>${msg("idoAccountLabel")}<#elseif !realm.loginWithEmailAllowed>${msg("username")}<#elseif !realm.registrationEmailAsUsername>${msg("usernameOrEmail")}<#else>${msg("email")}</#if></#assign>
            <@field.input name="username" label=label error=messagesPerField.getFirstError('username','password') autofocus=false autocomplete="${(enableWebAuthnConditionalUI?has_content)?then('username webauthn', 'username')}" value=login.username!'' />
            <#if phoneLogin><p id="ido-account-help" class="ido-account-help">${msg("idoPhoneHelp")}</p></#if>
            <@field.password name="password" label=msg("password") error="" forgotPassword=realm.resetPasswordAllowed autofocus=false autocomplete="current-password">
              <#if realm.rememberMe && !usernameHidden??><@field.checkbox name="rememberMe" label=msg("rememberMe") value=login.rememberMe?? /></#if>
            </@field.password>
          <#else>
            <@field.password name="password" label=msg("password") forgotPassword=realm.resetPasswordAllowed autofocus=false autocomplete="current-password">
              <#if realm.rememberMe && !usernameHidden??><@field.checkbox name="rememberMe" label=msg("rememberMe") value=login.rememberMe?? /></#if>
            </@field.password>
          </#if>
          <input type="hidden" id="id-hidden-input" name="credentialId" <#if auth.selectedCredential?has_content>value="${auth.selectedCredential}"</#if>/>
          <@buttons.loginButton />
          <p class="ido-return-hint"><#if storeLogin>${msg("idoStoreReturnHint")}<#elseif platformLogin>${msg("idoPlatformReturnHint")}<#else>${msg("idoReturnHint")}</#if></p>
        </form>
        <#if storeLogin><p class="ido-register-link"><a href="/manage/store/register">${msg("idoStoreRegister")}</a></p></#if>
        <script src="${url.resourcesPath}/js/ido-login.js?v=20260922-phone-v2" defer></script>
      </#if>
    </div></div>
    <@passkeys.conditionalUIData />
  <#elseif section = "socialProviders">
    <#if realm.password && social.providers?? && social.providers?has_content><@identityProviders.show social=social/></#if>
  <#elseif section = "info">
    <#if realm.password && realm.registrationAllowed && !registrationDisabled??>
      <div id="kc-registration-container"><div id="kc-registration"><span>${msg("noAccount")} <a href="${url.registrationUrl}">${msg("doRegister")}</a></span></div></div>
    </#if>
  </#if>
</@layout.registrationLayout>
