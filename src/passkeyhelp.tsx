import { useEffect, useState } from 'preact/hooks'
import { EmailCode } from './account'
import { KeyIcon, MailIcon } from './icons'
import { t } from './i18n'
import { onTestAddress } from './lib/sync'

/** Which phone or computer this is, for the fix steps below. The iPad says
 *  it's a Mac but has touch; the App Store app on a Mac is the iPad app. */
function device(): 'iphone' | 'mac' | 'android' | 'other' {
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  if (/iPhone|iPad|iPod/.test(ua)) return 'iphone'
  if (/Macintosh/.test(ua)) return navigator.maxTouchPoints > 1 ? 'iphone' : 'mac'
  return 'other'
}

function steps(): string[] {
  switch (device()) {
    case 'iphone': return [
      t('Settings → your name → iCloud → Passwords: turn on Sync.'),
      t('Settings → General → AutoFill & Passwords: turn on AutoFill Passwords and Passkeys, and tick Passwords.'),
      t('Removed the Passwords app? Get it again for free from the App Store.'),
    ]
    case 'mac': return [
      t('System Settings → your name → iCloud → Passwords: turn on Sync.'),
      t('System Settings → General → AutoFill & Passwords: turn on AutoFill Passwords and Passkeys.'),
    ]
    case 'android': return [
      t('Set a screen lock: a PIN, a pattern or a fingerprint.'),
      t('Settings → Passwords and accounts (or Google → Autofill): turn on Google Password Manager.'),
      t('Update Google Play services and Chrome, then try again.'),
    ]
    default: return [t('Turn on your browser’s password manager, or try Safari or Chrome.')]
  }
}

/** Shown when a passkey sheet failed. The phone only tells the page
 *  "canceled", whether the person said no or the phone couldn't make a
 *  passkey (its passwords app turned off or removed, no screen lock), so
 *  tapping again would hit the same wall. This says why in plain words, how
 *  to fix it, and offers the email code right here.
 *  `email`: the email way in is on; `onEmail` replaces the inline code box
 *  where the page already has one (Settings → Account). */
export function PasskeyHelp({ email, onEmail, onRetry, onToken }: {
  email: boolean
  onEmail?: () => void
  onRetry: () => void
  onToken?: (token: string) => void
}) {
  const [useEmail, setUseEmail] = useState(false)
  return (
    <div class="passkey-help" role="status">
      <p class="ph-title"><KeyIcon size={22} />{t('Passkey didn’t work?')}</p>
      <p class="ph-why">{t('Your phone keeps passkeys in its passwords app. If that’s turned off or removed, no passkey can be made or found.')}</p>
      <ol class="ph-steps">{steps().map((s, i) => <li key={i}><span class="ph-n">{i + 1}</span><span>{s}</span></li>)}</ol>
      {useEmail ? <>
        <p class="ph-email"><MailIcon size={22} />{t('We email you a 6-digit code. New here? It makes your account.')}</p>
        <EmailCode onToken={onToken} />
      </> : <div class="ph-buttons">
        {email && <button class="primary" onClick={() => onEmail ? onEmail() : setUseEmail(true)}>{t('Use my email instead')}</button>}
        <button onClick={onRetry}>{t('Try the passkey again')}</button>
      </div>}
    </div>
  )
}

/** How long the passkey window gets before email is offered. A browser that
 *  can't open one (Zen and other small browsers on a Mac) never says so: it
 *  just waits, for a minute or more. */
export const PASSKEY_PATIENCE = 5000

/** Under the button while it waits for a passkey: a bar that fills, then the
 *  way out to email, so nobody sits there wondering. */
export function PasskeyWait({ onEmail, other }: { onEmail: () => void; other?: string }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const id = setTimeout(() => setSlow(true), PASSKEY_PATIENCE); return () => clearTimeout(id) }, [])
  return (
    <div class="passkey-wait" role="status">
      {slow ? <button class="primary" onClick={onEmail}>{other ?? <><MailIcon size={22} />{t('Use my email instead')}</>}</button>
        : <div class="pw-bar" aria-hidden="true"><span style={{ animationDuration: PASSKEY_PATIENCE + 'ms' }} /></div>}
    </div>
  )
}

/** Only on the test site (pr-N.…pages.dev): its accounts and circles are
 *  test ones, apart from myquietbible.com, so nobody thinks theirs are lost.
 *  English only: nobody but the person testing ever sees it. */
export const TestSiteNote = () => onTestAddress()
  ? <p class="test-site-note">Test site: separate test accounts and circles. Your real ones are safe on myquietbible.com.</p> : null
