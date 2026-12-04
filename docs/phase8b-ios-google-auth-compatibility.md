# PR55 — iOS standalone Google Auth compatibility (Preview)

Operator observed Firebase missing initial state after Google sign-in in iPhone Home Screen PWA during PR54 step 393E. The same candidate Google role check succeeded in normal Safari on that phone. PC works. No Observer revocation has occurred.

## Approach and limitations
- A safe compatibility workaround, NOT a native PWA Google OAuth fix. iOS Home Screen web apps have a separate browsing/storage context. Firebase redirect flows also have cross-origin storage constraints. Do not switch blindly to signInWithRedirect, weaken browser privacy, or change authorized domains.
- Only exact staging Preview alias, iOS/iPadOS standalone detected by navigator.standalone or display-mode standalone, including desktop-mode iPad UA. Standard Safari and desktop/Android continue using existing Google popup. Detection is a UI guard, never authorization.
- Default login has compact Google Admin Safari guidance. Observer invitation dialog shows Safari guidance instead of credentials or Google popup on iOS standalone. Copy fixed HTTPS Preview URL only, or select it manually; open Safari independently and paste. No automatic navigation, no unsupported Safari URL schemes, no token/code/UID transfer, no shared login state. Owner's actual Google authorization still requires server proof in Safari, and Observer still uses isolated memory-only Firebase auth. Learner username/password unchanged.
- No database migration, no new environment variables, no Firebase/Cloudflare settings change, no API or server permission changes. Native Google login inside installed PWA remains unverified and unsupported by this workaround.
- References: https://firebase.google.com/docs/auth/web/redirect-best-practices ; https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html ; https://developer.apple.com/videos/play/wwdc2023/10120/

## Acceptance
1. Green CI and explicit merge, post-merge CI/Pages green.
2. iPhone PWA online, fresh build, logout if needed. Confirm compact Google Admin Safari help and invitation dialog; no Firebase popup from these paths. Copy URL and open actual Safari manually, not in-app browser. Verify correct alias, same second Gmail returns observer; verify Owner login separately using Owner Gmail, then sign out Owner in Safari if not needed. No credentials in screenshots.
3. PC normal Google Admin and candidate check unchanged. PWA learner B still signs in and reads 0/10. No new invitation/role change during test. Check D1 1 active Observer and 1 approved invitation, 10 DEMO accounts/version0, five submissions unchanged if needed.
4. Resume PR54 393E using PC plus iPhone Safari via documented compatibility route. Record direct installed-PWA Google login as not supported; do not count it as a native OAuth success. After separate approval revoke test Observer and check PC and iPhone Safari return 403. No global Firebase revocation.

Full in-PWA Google authentication, if required, needs a separately designed and reviewed flow with iOS lifecycle, OAuth state/nonce, token handling and browser testing. Do not claim Safari session carries back to PWA.
