import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { FolderCard, Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useUserSettings, useResolvedTheme } from '../hooks/useUserSettings';
import { lockStatus, lockPost, onLocked, rememberOpen, wasOpen, type LockStatus } from '../lib/appLock';

// THE PASSCODE LOCK'S SCREENS (29 Dec 2026). Martin: "add a passcode lock to the
// app like you suggested before". The check is the server's (server/app_lock.ts).
//
// The app itself is not mounted while locked, so nothing in it asks for data or
// saves a setting from an empty answer. A device let in last time is shown the
// app at once, and the server is asked behind it: opening the app must not cost
// a round trip every time.

const LATER = 'app_lock_later';
const pill = 'h-10 w-full rounded-full text-sm font-semibold disabled:opacity-50';

function Digits({ label, value, onChange, max = 6, focus, name, complete }: { label: string; value: string; onChange: (v: string) => void; max?: number; focus?: boolean; name: string; complete: string }) {
  return (
    <label className="block space-y-2">
      <span className="block px-1 text-xs text-muted-foreground">{label}</span>
      <input data-lock-field={name} type="password" inputMode="numeric" pattern="[0-9]*" autoComplete={complete} autoFocus={focus} maxLength={max}
        value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, max))}
        className="block h-10 w-full rounded-full border border-border bg-background px-4 text-center text-base tracking-[0.4em] text-foreground outline-none focus:border-primary" />
    </label>
  );
}
const Problem = ({ text }: { text: string }) => (text ? <p role="alert" data-lock-error="" className="px-1 text-xs text-destructive">{text}</p> : null);

/** Choose a passcode: the first one, or a new one. */
function ChooseForm({ needsPin, onDone, cancel, cancelText }: { needsPin: boolean; onDone: () => void; cancel: () => void; cancelText: string }) {
  const [code, setCode] = useState(''), [again, setAgain] = useState(''), [pin, setPin] = useState('');
  const [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return;
    if (code.length !== 6) return setProblem('Choose 6 digits.');
    if (code !== again) return setProblem('The two passcodes are not the same.');
    if (needsPin && !pin) return setProblem('Enter your Auto-Trade PIN.');
    setBusy(true); const bad = await lockPost('set', { passcode: code, pin }); setBusy(false);
    if (bad) return setProblem(bad);
    rememberOpen(true); onDone();
  };
  return (
    <form onSubmit={submit} className="space-y-5" data-lock-form="choose">
      <Digits name="code" label="New passcode (6 digits)" value={code} onChange={setCode} complete="new-password" />
      <Digits name="again" label="Same passcode again" value={again} onChange={setAgain} complete="new-password" />
      {needsPin && <Digits name="pin" label="Your Telegram Auto-Trade PIN" value={pin} onChange={setPin} max={12} complete="off" />}
      <Problem text={problem} />
      <div className="flex gap-3">
        <button type="button" onClick={cancel} className={cn(pill, 'bg-muted text-foreground')}>{cancelText}</button>
        <button type="submit" data-lock-save="" disabled={busy} className={cn(pill, 'bg-primary text-primary-foreground')}>{busy ? 'Saving' : 'Set passcode'}</button>
      </div>
    </form>
  );
}

function OpenForm({ onDone, forgot }: { onDone: () => void; forgot: () => void }) {
  const [code, setCode] = useState(''), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const send = async (c: string) => {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setProblem('');
    const bad = await lockPost('open', { passcode: c }); busyRef.current = false; setBusy(false);
    if (bad) { setCode(''); return setProblem(bad); }
    rememberOpen(true); onDone();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void send(code); else setProblem('The passcode is 6 digits.'); }} className="space-y-5" data-lock-form="open">
      {/* The sixth digit sends it: no button to reach for in market hours. */}
      <Digits name="code" label="Passcode" value={code} focus complete="current-password" onChange={(v) => { setCode(v); if (v.length === 6) void send(v); }} />
      <Problem text={problem} />
      <div className="flex gap-3">
        <button type="button" onClick={forgot} className={cn(pill, 'bg-muted text-foreground')}>Forgot it?</button>
        <button type="submit" disabled={busy} className={cn(pill, 'bg-primary text-primary-foreground')}>{busy ? 'Checking' : 'Unlock'}</button>
      </div>
    </form>
  );
}

function LockPage({ children, title }: { children: ReactNode; title: string }) {
  const { settings } = useUserSettings(); const theme = useResolvedTheme();
  // As App.tsx does, which is not mounted here.
  useEffect(() => {
    const c = document.documentElement.classList;
    c.remove('dark', 'light'); c.add(theme); c.toggle('neu', !!settings.neumorphic);
  }, [theme, settings.neumorphic]);
  return (
    <div data-app-lock="" className="min-h-screen bg-background p-4 font-sans text-foreground pt-[calc(env(safe-area-inset-top)+15vh)]">
      <style>{`:root, .dark { --primary: ${settings.accentColor}; --ring: ${settings.accentColor}80; }`}</style>
      <FolderCard title={title} icon={<Lock className="h-4 w-4" />} className="mx-auto w-full max-w-md">
        <div className="space-y-5 px-5 pb-5 pt-1">{children}</div>
      </FolderCard>
    </div>
  );
}

export function AppLock({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<LockStatus | null>(null);
  const [asked, setAsked] = useState(false);          // the server has answered, or could not be reached
  const [forgot, setForgot] = useState(false);
  const [later, setLater] = useState(() => { try { return sessionStorage.getItem(LATER) === '1'; } catch { return false; } });
  const early = useRef(wasOpen());                    // drawn before the answer
  useEffect(() => {
    let gone = false;
    const ask = () => lockStatus().then((s) => { if (gone) return; if (s) { setSt(s); rememberOpen(!s.locked); } setAsked(true); });
    void ask();
    const off = onLocked(() => { void ask(); });
    return () => { gone = true; off(); };
  }, []);

  if (!asked) return early.current ? <>{children}</> : <div className="min-h-screen bg-background" />;
  // A fresh start of the page: every read is asked for again, now that they will be answered.
  const enter = () => window.location.reload();
  if (st?.locked) {
    return forgot
      ? <LockPage title="New Passcode"><p className="text-xs leading-relaxed text-muted-foreground">Your PIN lets you choose a new passcode. Your other devices will ask for it.</p>
          <ChooseForm needsPin={st.needsPin} onDone={enter} cancel={() => setForgot(false)} cancelText="Back" /></LockPage>
      : <LockPage title="App Locked"><OpenForm onDone={enter} forgot={() => setForgot(true)} /></LockPage>;
  }
  if (st && !st.set && !later) {
    const skip = () => { try { sessionStorage.setItem(LATER, '1'); } catch { /* asked again */ } setLater(true); };
    return (
      <LockPage title="Set Passcode">
        <p className="text-xs leading-relaxed text-muted-foreground">Anyone with this app's link can open it until you choose a passcode. Each device then stays unlocked for 30 days after its last use.</p>
        <ChooseForm needsPin={st.needsPin} onDone={enter} cancel={skip} cancelText="Later" />
      </LockPage>
    );
  }
  return <>{children}</>;
}

/** The Control page's card: set or change it, or lock this device now. */
export function PasscodeCard() {
  const [st, setSt] = useState<LockStatus | null>(null), [edit, setEdit] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => { void lockStatus().then(setSt); }, []);
  if (!st) return null;
  const lockNow = async () => {
    const bad = await lockPost('close'); if (bad) return setNote(bad);
    rememberOpen(false); window.location.reload();
  };
  return (
    <Card className="bg-card border-0" data-passcode-card="">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90 flex items-center gap-1.5"><Lock className="w-4 h-4 text-primary" /> App Passcode</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 pt-1">
        <p className="text-xs text-muted-foreground leading-relaxed">
          {!st.set ? "Not set. Anyone with this app's link can open it."
            : !st.on ? 'Set, but switched off on the server (APP_LOCK).'
            : 'On. Each device stays unlocked for 30 days after its last use. A new passcode locks all your other devices.'}
        </p>
        {edit
          ? <ChooseForm needsPin={st.needsPin} onDone={() => window.location.reload()} cancel={() => setEdit(false)} cancelText="Cancel" />
          : <div className="flex gap-3">
              <button type="button" data-lock-edit="" onClick={() => setEdit(true)} className={cn(pill, st.set ? 'bg-muted text-foreground' : 'bg-primary text-primary-foreground')}>{st.set ? 'Change' : 'Set passcode'}</button>
              {st.on && <button type="button" data-lock-now="" onClick={lockNow} className={cn(pill, 'bg-primary text-primary-foreground')}>Lock now</button>}
            </div>}
        <Problem text={note} />
      </CardContent>
    </Card>
  );
}
