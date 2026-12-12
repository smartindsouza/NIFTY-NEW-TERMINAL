import { useState, useEffect, useRef } from 'react';
import { FolderCard } from '@/components/ui/card';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { ExternalLink, Info, CheckCircle2, Key, Sparkles, LogOut, KeyRound, PlugZap } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useLocation } from 'wouter';

export function KiteLogin() {
  const [, setLocation] = useLocation();
  const [requestToken, setRequestToken] = useState('');
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [error, setError] = useState('');
  
  const { data: authStatus, refetch } = useQuery({
    queryKey: ['auth-status'],
    queryFn: async () => {
      const res = await axios.get('/api/auth/status');
      return res.data;
    }
  });

  // Dhan (11 Nov 2026): when the server is on Dhan this page shows Dhan's
  // connection instead of the Zerodha login steps — Dhan logs itself in by TOTP
  // every day, so there is nothing to do here.
  const onDhan = authStatus?.broker === 'dhan';
  const { data: dhan, isLoading: dhanLoading } = useQuery({
    queryKey: ['dhan-status'],
    enabled: onDhan,
    refetchInterval: 60000,
    queryFn: async () => (await axios.get('/api/dhan/status')).data,
  });

  const hasProcessedRef = useRef(false);

  // Handle callback redirect automatically if the URL has ?request_token=... or errors
  useEffect(() => {
    if (hasProcessedRef.current) return;
    
    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get('request_token');
    const status = urlParams.get('status');
    const message = urlParams.get('message');

    if (token) {
      hasProcessedRef.current = true;
      handleManualAuth(token);
      window.history.replaceState({}, document.title, '/kite-login');
    } else if (status === 'error' && message) {
      hasProcessedRef.current = true;
      setError(decodeURIComponent(message));
      window.history.replaceState({}, document.title, '/kite-login');
    }
  }, []);

  const handleManualAuth = async (token = requestToken) => {
    if (!token) {
      setError('Please enter a request token');
      return;
    }
    
    setIsAuthenticating(true);
    setError('');
    
    try {
      await axios.post('/api/auth/manual', { request_token: token });
      await refetch();
      setLocation('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to authenticate');
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleSimulateAuth = async () => {
    setIsAuthenticating(true);
    setError('');
    
    try {
      await axios.post('/api/auth/simulate');
      await refetch();
      setLocation('/');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to activate simulation sandbox session');
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await axios.post('/api/auth/disconnect');
      await refetch();
    } catch (err: any) {
      setError('Failed to disconnect active session');
    }
  };

  const appUrl = window.location.origin + '/kite-login';

  // "2026-11-12 22:41" (IST wall clock from the server) → "12 Nov, 10:41 PM".
  const ist12 = (v?: string | null) => {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return v || '—';
    const h = Number(m[4]);
    const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2]) - 1];
    return `${Number(m[3])} ${mon}, ${h % 12 || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const dayOnly = (v?: string | null) => {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return v || '—';
    return `${Number(m[3])} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2]) - 1]} ${m[1]}`;
  };

  if (onDhan) {
    const ok = dhan?.connected === true;
    const rows: [string, any][] = [
      ['Account', dhan?.profile?.name || '—'],
      ['Login', dhan?.loginRoute || '—'],
      ['Session valid until', ist12(dhan?.tokenValidUntilIst)],
      ['Market data', dhan?.dataApi || '—'],
      ['Data plan', dhan?.profile?.dataPlan ? `${dhan.profile.dataPlan}${dhan?.profile?.dataValidity ? ` · until ${dayOnly(dhan.profile.dataValidity)}` : ''}` : '—'],
      ['NIFTY 50', dhan?.niftyLtp != null ? Number(dhan.niftyLtp).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'],
    ];
    return (
      <div className="p-4 md:p-8 max-w-[1600px] w-full mx-auto animate-in fade-in duration-500">
        {/* The Dhan connection card IS the header card: the title tab sat over an empty
            strip with the connection card below it (11 Dec 2026). */}
        <FolderCard icon={<PlugZap className="w-4 h-4" />} title="Broker: Dhan" chip={dhanLoading ? 'Checking' : ok ? 'Live' : 'Offline'}
          chipTone={dhanLoading ? 'muted' : ok ? 'up' : 'down'}>
          {/* pb-6: a FolderCard body has no padding of its own at the foot, so its
              last line sat on the card's bottom edge (Martin's screenshot, 12 Dec
              2026). */}
          <CardContent className="space-y-5 pt-1 pb-6">
            <Button variant="outline" size="sm" className={ok ? "bg-green-500/10 text-green-500 border-green-500/20 pointer-events-none" : "bg-red-500/10 text-red-500 border-red-500/20 pointer-events-none"}>
              {ok ? <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" /> : <Info className="w-3.5 h-3.5 mr-1.5" />}
              {dhanLoading ? 'Checking Dhan…' : ok ? 'Dhan Connected (Live)' : 'Dhan not connected'}
            </Button>
            {!dhanLoading && !ok && (
              <p className="text-xs text-red-500">{dhan?.error || dhan?.lastLoginError || 'Dhan did not answer.'}</p>
            )}
            <div className="divide-y divide-border rounded-md border border-border">
              {rows.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 px-3 py-2.5 text-xs">
                  <span className="text-muted-foreground">{k}</span>
                  <span className="text-foreground text-right">{v}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Prices, charts, positions and orders all go through Dhan. It logs in by itself every day, so there is nothing to do here, and no Zerodha login is needed.
            </p>
            <Button onClick={() => setLocation('/')} className="text-xs h-8 bg-primary text-primary-foreground hover:bg-primary/90">
              Go to Dashboard
            </Button>
          </CardContent>
        </FolderCard>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-[1600px] w-full mx-auto animate-in fade-in duration-500">
      <div className="space-y-6">
        {/* Step 1 is the header card's body, so the title tab is not left over an empty
            strip (11 Dec 2026). */}
        <FolderCard icon={<KeyRound className="w-4 h-4" />} title="Kite Login">
          <CardHeader className="pt-1">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">1</div>
              <CardTitle className="text-sm font-semibold">Set Redirect URL</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pb-6">
            <p className="text-xs text-muted-foreground">
              Go to <a href="https://developers.kite.trade" target="_blank" rel="noreferrer" className="text-primary hover:underline">developers.kite.trade</a>, open your app, and set the redirect URL to this app's <code className="bg-muted px-1.5 py-0.5 rounded text-primary">/kite-login</code> page:
            </p>
            {/* The address breaks where it reads naturally, after "https://" and
                before "/kite-login", not mid-word ("railway.ap" / "p/kite-login"
                with break-all). A part still too wide for the box breaks inside. */}
            <div className="bg-background rounded-xl p-3 font-mono text-xs text-primary [overflow-wrap:break-word] select-all">
              {(() => { const m = /^(https?:\/\/)?(.*?)(\/[^/]*)?$/.exec(appUrl || ''); return m ? <>{m[1]}<wbr />{m[2]}<wbr />{m[3]}</> : appUrl; })()}
            </div>
            <p className="text-xs text-muted-foreground">
              Copy the above URL and paste it as the redirect URL in your Kite app settings. After saving, come back here and click Login.
            </p>
          </CardContent>
        </FolderCard>

        <Card className="bg-card border-0 relative overflow-hidden">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">2</div>
              <CardTitle className="text-sm font-semibold">Login with Zerodha</CardTitle>
            </div>
</CardHeader>
          <CardContent className="space-y-6">
            {error && (
              <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-md text-xs text-red-500 flex items-start gap-2">
                 <Info className="w-4 h-4 mt-0.5 shrink-0" />
                 <p>{error}</p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              After setting the redirect URL, click below. Kite will redirect you back here automatically with your token — no copy-pasting needed.
            </p>
            
            {authStatus?.status === 'connected' ? (
              <div className="flex flex-col items-start gap-3">
                <Button variant="outline" size="sm" className={authStatus.simulated ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20 hover:bg-emerald-500/20 pointer-events-none" : "bg-green-500/10 text-green-500 border-green-500/20 hover:bg-green-500/20 pointer-events-none"}>
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                  {/* The server reports which broker is live (11 Nov 2026, Zerodha -> Dhan
                      move). This label used to say "Kite Connected" for any connected
                      status, so with Dhan running it still claimed a Zerodha session. */}
                  {authStatus.broker === 'dhan' ? 'Dhan Connected (Live)'
                    : <>Kite Connected Successfully {authStatus.simulated ? "(Simulated Demo Sandbox)" : "(Live)"}</>}
                </Button>
                <p className="text-xs text-muted-foreground mb-2">
                  {authStatus.broker === 'dhan'
                    ? "Prices, charts and your Dhan positions come from Dhan, which logs in by itself each day. Zerodha is not being used — no Zerodha login needed."
                    : authStatus.simulated 
                    ? "Interactive Sandbox Mode is active. Live option chain quotes, reporting books, and mock order routers are powered by high-fidelity simulated feeds." 
                    : "Your live Zerodha Kite session is authenticated and active for today."}
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button onClick={() => setLocation('/')} className="text-xs h-8 bg-primary text-primary-foreground hover:bg-primary/90">
                    Go to Dashboard
                  </Button>
                  {/* Disconnect clears the Zerodha token only — meaningless on Dhan. */}
                  {authStatus.broker !== 'dhan' && (
                  <Button variant="outline" onClick={() => handleDisconnect()} className="text-xs h-8 border-0 text-muted-foreground hover:text-foreground">
                    <LogOut className="w-3.5 h-3.5 mr-1.5" />
                    Disconnect Session
                  </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4">
                <div className="flex flex-wrap items-center gap-4 w-full">
                  <Button 
                    onClick={() => {
                      if (authStatus?.loginUrl) window.location.href = authStatus.loginUrl;
                    }}
                    disabled={!authStatus?.loginUrl}
                    className="text-xs h-8 bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                    Connect Active Zerodha Account
                  </Button>
                  
                  <Button
                    variant="outline"
                    onClick={handleSimulateAuth}
                    disabled={isAuthenticating}
                    className="text-xs h-8 border-emerald-500/30 text-emerald-500 bg-emerald-500/5 hover:bg-emerald-500/10 hover:text-emerald-400"
                  >
                    <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                    Activate High-Fidelity Simulator
                  </Button>
                </div>
                {authStatus?.loginUrl && (
                  <p className="text-xs text-muted-foreground font-mono">
                    API Key in use: {authStatus.loginUrl.split('api_key=')[1]?.split('&')[0]?.substring(0, 6)}...
                  </p>
                )}
                {!authStatus?.loginUrl && (
                  <p className="text-xs text-muted-foreground">
                    KITE_API_KEY environment variable is not defined on the server. If you don't have premium Kite developer credentials, simply click <span className="text-emerald-400 font-medium font-sans">Activate High-Fidelity Simulator</span> to test and run the full application!
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card border-0 relative overflow-hidden">
          <CardHeader>
             <div className="flex items-center gap-3">
              <div className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">3</div>
              <CardTitle className="text-sm font-semibold">Paste a Token</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <CardDescription className="text-xs">If the redirect didn't work or you already have a token from another source.</CardDescription>
            <Tabs defaultValue="request_token" className="w-full mt-2">
              <TabsList className="mb-4 bg-background">
                <TabsTrigger value="request_token" className="data-[state=active]:bg-card rounded-full px-6 text-xs">Request Token</TabsTrigger>
                <TabsTrigger value="access_token" className="data-[state=active]:bg-card rounded-full px-6 text-xs opacity-50 cursor-not-allowed">Access Token</TabsTrigger>
              </TabsList>
              <TabsContent value="request_token" className="space-y-4">
                <div className="flex items-start gap-3 p-3 bg-secondary/30 rounded-md border border-0">
                  <Info className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                  <p className="text-xs text-muted-foreground leading-relaxed min-w-0 [overflow-wrap:anywhere]">
                    From the redirect URL, copy the <span className="text-primary font-mono">request_token</span> value:<br />
                    <span className="font-mono opacity-60">...?request_token=</span><span className="text-primary font-mono font-bold">PASTE_THIS</span><span className="font-mono opacity-60">&action=login&status=success</span>
                  </p>
                </div>
                
                <div className="space-y-2">
                  <Input 
                    placeholder="Paste request_token here..." 
                    type="password"
                    value={requestToken}
                    onChange={(e) => setRequestToken(e.target.value)}
                    className="bg-background border-0/20 font-mono"
                  />
                  {error && <p className="text-xs text-red-500">{error}</p>}
                </div>
                
                <Button 
                  onClick={() => handleManualAuth()} 
                  disabled={!requestToken || isAuthenticating}
                  className="text-xs h-8 bg-muted text-foreground hover:bg-muted/80"
                >
                  {isAuthenticating ? 'Authenticating...' : 'Authenticate'}
                </Button>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
