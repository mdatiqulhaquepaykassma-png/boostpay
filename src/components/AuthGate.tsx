import { FC, useState, useEffect } from 'react';
import { ArrowRight, Eye, EyeOff, Mail, Lock, Loader2, Gift, Users, KeyRound, Check, AlertTriangle } from 'lucide-react';
import { BoostPayStore } from '../services/store';
import { User } from '../types';
import { useCurrency } from '../lib/currency';
import { requiresSignupEmailVerification } from '../lib/gmail-alias';

interface Props {
  onLoginUser: (user: User) => void;
}

export const AuthGate: FC<Props> = ({ onLoginUser }) => {
  // Bonus amounts are stored in USD; show them in the visitor's display currency
  // (the picker is reachable after sign-in, the rate table is public).
  const { price } = useCurrency();
  const [tab, setTab] = useState<'LOGIN' | 'SIGNUP'>('LOGIN');

  // Login form state (strictly Email and Password)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Signup form state
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [signupError, setSignupError] = useState('');
  const [signupNotice, setSignupNotice] = useState('');
  // live validation of the refer code field (public check-code endpoint)
  const [refCheck, setRefCheck] = useState<any>(null);
  // the automatic welcome bonus (no code needed) — advertised before signup
  const [welcomeOffer, setWelcomeOffer] = useState<any>(null);
  const [refChecking, setRefChecking] = useState(false);
  const [isSigningUp, setIsSigningUp] = useState(false);
  const [signupStep, setSignupStep] = useState<'DETAILS' | 'VERIFY'>('DETAILS');
  const [signupVerificationCode, setSignupVerificationCode] = useState('');
  const [signupVerificationProof, setSignupVerificationProof] = useState('');
  const [signupVerificationMaskedEmail, setSignupVerificationMaskedEmail] = useState('');
  const [showForgot, setShowForgot] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotNewPass, setForgotNewPass] = useState('');
  const [forgotStep, setForgotStep] = useState<'EMAIL'|'RESET'>( 'EMAIL');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);

  const [referralCode, setReferralCode] = useState(() => {
    try {
      const h = window.location.hash || '';
      const m = h.match(/#\/join-ref\/([\w-]+)/) || h.match(/#\/join\/([\w-]+)/);
      if (m) return m[1];
      const q = new URLSearchParams(window.location.search);
      return q.get('ref') || q.get('referral') || localStorage.getItem('boostpay_pending_ref') || '';
    } catch { return ''; }
  });

  useEffect(()=>{
    if (referralCode) {
      try { localStorage.setItem('boostpay_pending_ref', referralCode); } catch {}
    }
  },[referralCode]);
  // auto-switch to signup if ref present
  useEffect(()=>{
    if (referralCode) setTab('SIGNUP');
  },[]);

  // Validate the code as the user types — a wrong code must not be a surprise
  // after signup. Cosmetic only: an unknown code never blocks registration.
  useEffect(() => {
    let alive = true;
    fetch('/api/promo/welcome').then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (alive && j && j.welcome && j.welcome.valid) setWelcomeOffer(j.welcome);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const c = referralCode.trim().replace(/^#/, '').replace(/^REF-?/i, '');
    if (!c) { setRefCheck(null); setRefChecking(false); return; }
    let dead = false;
    setRefChecking(true);
    const t = setTimeout(async () => {
      const r = await BoostPayStore.checkReferCode(c);
      if (!dead) { setRefCheck(r); setRefChecking(false); }
    }, 450);
    return () => { dead = true; clearTimeout(t); };
  }, [referralCode]);

  const cleanLocal = (v: string) => {
    let s = v.trim().toLowerCase().replace(/\s+/g,'');
    // auto-remove trailing gmail.com (with optional @/.) typed by mistake on phone to prevent double @gmail.com
    // handles: abir567gmail.com, abir567@gmail.com, abir567@gmail.com@gmail.com, abir567.gmail.com
    let prev = '';
    while (prev !== s) {
      prev = s;
      s = s.replace(/@gmail\.com$/i, '');
      s = s.replace(/\.gmail\.com$/i, '');
      s = s.replace(/gmail\.com$/i, '');
      // also handle without dot: gmailcom (phone typo)
      s = s.replace(/@gmailcom$/i, '');
      s = s.replace(/\.gmailcom$/i, '');
      s = s.replace(/gmailcom$/i, '');
    }
    s = s.split('@')[0].replace(/[@.]+$/g, '');
    return s;
  };
  const toGmail = (v: string) => {
    const s = cleanLocal(v);
    return s ? s + '@gmail.com' : '';
  };
  const handleUserLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const cleanEmail = toGmail(loginEmail);
    if (!cleanEmail || !cleanLocal(loginEmail)) {
      setLoginError('Please enter your Gmail username (example: abir567 → abir567@gmail.com)');
      return;
    }

    if (!loginPassword.trim()) {
      setLoginError('Please enter your account password.');
      return;
    }

    setIsLoggingIn(true);
    try {
      const res = await BoostPayStore.loginUser(cleanEmail, loginPassword);
      if (!res.success || !res.user) {
        setLoginError(res.error || 'Invalid email or password.');
      } else {
        onLoginUser(res.user);
      }
    } catch (err: any) {
      setLoginError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const completeSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignupError('');
    setSignupNotice('');

    const cleanEmail = toGmail(signupEmail);
    if (!cleanEmail || !cleanLocal(signupEmail)) {
      setSignupError('Please enter your Gmail username (example: abir567 → abir567@gmail.com)');
      return;
    }

    if (!signupPassword) {
      setSignupError('Please set a security password.');
      return;
    }

    if (signupPassword.length < 6) {
      setSignupError('Password must be at least 6 characters long.');
      return;
    }

    if (signupPassword !== confirmPassword) {
      setSignupError('Passwords do not match.');
      return;
    }

    setIsSigningUp(true);
    try {
      const cleanRefer = referralCode.trim().replace(/^#/,'').replace(/^REF-?/i,'');
      if (requiresSignupEmailVerification(cleanEmail) && !signupVerificationProof) {
        const started = await BoostPayStore.startSignupEmailVerification(cleanEmail);
        setSignupVerificationMaskedEmail(started.maskedEmail || cleanEmail);
        setSignupVerificationCode('');
        setSignupStep('VERIFY');
        setSignupError('');
        return;
      }
      const newUser = await BoostPayStore.registerUser(
        cleanEmail,
        signupPassword,
        cleanRefer || undefined,
        signupVerificationProof || undefined
      );
      try { localStorage.removeItem('boostpay_pending_ref'); } catch {}
      try { if (window.location.hash.includes('join-ref')||window.location.hash.includes('join')) history.replaceState(null,'',window.location.pathname+window.location.search); } catch {}
      onLoginUser(newUser);
    } catch (err: any) {
      setSignupError(err.message || 'Registration failed.');
    } finally {
      setIsSigningUp(false);
    }
  };

  const completeSignupVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignupError('');
    setSignupNotice('');
    const cleanEmail = toGmail(signupEmail);
    if (!cleanEmail || !requiresSignupEmailVerification(cleanEmail)) {
      setSignupError('This verification request is no longer valid. Return to signup and check the Gmail address.');
      return;
    }
    if (!signupVerificationProof && !/^\d{6}$/.test(signupVerificationCode.trim())) {
      setSignupError('Enter the six-digit code sent to your Gmail inbox.');
      return;
    }

    setIsSigningUp(true);
    try {
      let proof = signupVerificationProof;
      if (!proof) {
        const verified = await BoostPayStore.verifySignupEmail(cleanEmail, signupVerificationCode.trim());
        proof = verified.proof;
        setSignupVerificationProof(proof);
      }
      const cleanRefer = referralCode.trim().replace(/^#/,'').replace(/^REF-?/i,'');
      const newUser = await BoostPayStore.registerUser(cleanEmail, signupPassword, cleanRefer || undefined, proof);
      try { localStorage.removeItem('boostpay_pending_ref'); } catch {}
      try { if (window.location.hash.includes('join-ref')||window.location.hash.includes('join')) history.replaceState(null,'',window.location.pathname+window.location.search); } catch {}
      onLoginUser(newUser);
    } catch (err: any) {
      const message = err.message || 'Could not complete signup.';
      if (/email verification expired|verify this gmail inbox/i.test(message)) setSignupVerificationProof('');
      setSignupError(message);
    } finally {
      setIsSigningUp(false);
    }
  };

  const resendSignupVerification = async () => {
    setSignupError('');
    setSignupNotice('');
    const cleanEmail = toGmail(signupEmail);
    setIsSigningUp(true);
    try {
      const started = await BoostPayStore.startSignupEmailVerification(cleanEmail);
      setSignupVerificationMaskedEmail(started.maskedEmail || cleanEmail);
      setSignupVerificationCode('');
      setSignupVerificationProof('');
      setSignupNotice('A new verification code was sent. Check your inbox and spam folder.');
    } catch (err: any) {
      setSignupError(err.message || 'Could not resend the verification code.');
    } finally {
      setIsSigningUp(false);
    }
  };

  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotErr(''); setForgotMsg('');
    const cleanForgot = toGmail(forgotEmail);
    if (!cleanForgot || !cleanLocal(forgotEmail)) { setForgotErr('Enter Gmail username (e.g. abir567)'); return; }
    setForgotLoading(true);
    const res = await BoostPayStore.forgotPassword(cleanForgot);
    setForgotLoading(false);
    if (res.success) {
      setForgotMsg('Code sent to your email. Please check inbox/spam folder.');
      setForgotStep('RESET');
    } else setForgotErr(res.error||'Failed');
  };
  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotErr(''); setForgotMsg('');
    if (!forgotCode.trim() || forgotNewPass.length < 4) { setForgotErr('Code and new password (min 4 chars) required'); return; }
    setForgotLoading(true);
    const cleanForgot = toGmail(forgotEmail);
    const res = await BoostPayStore.resetPassword(cleanForgot, forgotCode.trim(), forgotNewPass);
    setForgotLoading(false);
    if (res.success) {
      setForgotMsg('Password updated — please sign in with your new password ✅');
      setTimeout(()=> { setShowForgot(false); setForgotStep('EMAIL'); setForgotCode(''); setForgotNewPass(''); setForgotMsg(''); setForgotErr(''); setTab('LOGIN'); setLoginEmail(cleanForgot); setLoginError(''); }, 1500);
    } else setForgotErr(res.error||'Failed');
  };

  return (
    <div className="flex min-h-screen w-full flex-col justify-center px-4 py-8">
      {/* Auth Card */}
      <div className="max-w-md w-full mx-auto rounded-3xl border border-zinc-800 bg-zinc-900/90 p-5 shadow-2xl backdrop-blur-xl">
        {/* Tab Switcher */}
        <div className="flex rounded-2xl bg-zinc-950 p-1 mb-5 border border-zinc-800/80">
          <button
            type="button"
            onClick={() => { setTab('LOGIN'); setLoginError(''); }}
            className={`flex-1 rounded-xl py-2.5 text-xs font-semibold transition cursor-pointer ${
              tab === 'LOGIN'
                ? 'bg-amber-500 text-zinc-950 shadow-md font-bold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setTab('SIGNUP'); setSignupError(''); }}
            className={`flex-1 rounded-xl py-2.5 text-xs font-semibold transition cursor-pointer ${
              tab === 'SIGNUP'
                ? 'bg-amber-500 text-zinc-950 shadow-md font-bold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* 1. Sign In Form (Strictly Email & Password) */}
        {tab === 'LOGIN' && (
          <form onSubmit={handleUserLogin} className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-amber-400" /> Email
              </label>
              <div className="flex items-center rounded-2xl border border-zinc-800 bg-zinc-950 focus-within:border-amber-500 overflow-hidden">
                <input
                  type="text"
                  autoComplete="username"
                  required
                  placeholder="abir567"
                  value={cleanLocal(loginEmail)}
                  onChange={(e) => setLoginEmail(cleanLocal(e.target.value))}
                  className="flex-1 bg-transparent px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none"
                />
                <span className="pr-3.5 text-xs font-mono text-zinc-400 select-none">@gmail.com</span>
              </div>
              <p className="text-[10px] text-zinc-500 mt-1">Just type abir567 → auto abir567@gmail.com (fixed, cannot remove)</p>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-400" /> Password
              </label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="Enter your account password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-amber-500 focus:outline-none pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  className="absolute right-3 top-2.5 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <p className="rounded-xl bg-red-950/40 border border-red-500/30 p-2.5 text-xs text-red-400">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full h-12 rounded-2xl bg-amber-500 text-xs font-bold text-zinc-950 hover:bg-amber-400 active:scale-[0.98] transition shadow-lg shadow-amber-500/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isLoggingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying credentials...</span>
                </>
              ) : (
                <>
                  <span>Sign In to Wallet</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
            <div className="pt-1 flex justify-end">
              <button type="button" onClick={()=> { setShowForgot(true); setForgotStep('EMAIL'); setForgotErr(''); setForgotMsg(''); }} className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 cursor-pointer">Forgot password?</button>
            </div>
          </form>
        )}

        {/* 2. Create Account Form */}
        {tab === 'SIGNUP' && (
          <form onSubmit={signupStep === 'VERIFY' ? completeSignupVerification : completeSignup} className="space-y-3.5">
            {signupStep === 'VERIFY' ? (
              <>
                <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-4">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-white"><Mail className="h-4 w-4 text-amber-400" /> Verify your Gmail inbox</h3>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-300">
                    This username pattern must verify inbox ownership before signup. We sent a six-digit code to <b className="text-amber-300">{signupVerificationMaskedEmail || toGmail(signupEmail)}</b>.
                  </p>
                  <p className="mt-2 text-[10px] text-zinc-500">The code expires in 15 minutes. No profile or sign-in session exists until verification succeeds and you finish signup.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-[11px] font-medium text-zinc-300">Six-digit email code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    disabled={!!signupVerificationProof}
                    value={signupVerificationCode}
                    onChange={(e) => setSignupVerificationCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-center font-mono text-lg tracking-[0.35em] text-zinc-100 placeholder-zinc-700 focus:border-amber-500 focus:outline-none disabled:opacity-50"
                  />
                </div>
                {signupVerificationProof && (
                  <p className="flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-2.5 text-xs text-emerald-300"><Check className="h-3.5 w-3.5" /> Inbox verified. Finish creating your account.</p>
                )}
                {signupNotice && <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-2.5 text-xs text-emerald-300">{signupNotice}</p>}
                {signupError && (
                  <p className="rounded-xl border border-red-500/30 bg-red-950/40 p-2.5 text-xs text-red-400">{signupError}</p>
                )}
                <button
                  type="submit"
                  disabled={isSigningUp}
                  className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl bg-amber-500 text-xs font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.98] disabled:opacity-60"
                >
                  {isSigningUp ? <><Loader2 className="h-4 w-4 animate-spin" /><span>{signupVerificationProof ? 'Creating account...' : 'Verifying code...'}</span></> : <><span>{signupVerificationProof ? 'Finish Account Creation' : 'Verify & Create Account'}</span><ArrowRight className="h-4 w-4" /></>}
                </button>
                <div className="flex items-center justify-between gap-3 text-[11px]">
                  <button
                    type="button"
                    disabled={isSigningUp}
                    onClick={() => { setSignupStep('DETAILS'); setSignupVerificationCode(''); setSignupVerificationProof(''); setSignupVerificationMaskedEmail(''); setSignupError(''); setSignupNotice(''); }}
                    className="text-zinc-400 hover:text-white disabled:opacity-50"
                  >Use another address</button>
                  {!signupVerificationProof && <button type="button" disabled={isSigningUp} onClick={resendSignupVerification} className="font-semibold text-amber-400 hover:text-amber-300 disabled:opacity-50">Resend code</button>}
                </div>
              </>
            ) : (
              <>
            <div>
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-amber-400" /> Email Address
              </label>
              <div className="flex items-center rounded-2xl border border-zinc-800 bg-zinc-950 focus-within:border-amber-500 overflow-hidden">
                <input
                  type="text"
                  autoComplete="username"
                  required
                  placeholder="abir567"
                  value={cleanLocal(signupEmail)}
                  onChange={(e) => setSignupEmail(cleanLocal(e.target.value))}
                  className="flex-1 bg-transparent px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none"
                />
                <span className="pr-3.5 text-xs font-mono text-zinc-400 select-none">@gmail.com</span>
              </div>
              <p className="text-[10px] text-zinc-500 mt-1">Just type abir567 → auto abir567@gmail.com (fixed, cannot remove)</p>
              {/* sequential ID hint removed per user request */}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-400" /> Set Security Password
              </label>
              <div className="relative">
                <input
                  type={showSignupPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  placeholder="Create a strong password (min 6 chars)"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-amber-500 focus:outline-none pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowSignupPassword(!showSignupPassword)}
                  className="absolute right-3 top-2.5 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  {showSignupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5">
                Confirm Password
              </label>
              <input
                type={showSignupPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              {welcomeOffer && (
                <div className="mb-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-[10px] font-mono text-emerald-300">
                  🎁 New account welcome bonus {price(Number(welcomeOffer.bonusPerUser))}
                  {Number(welcomeOffer.bonusLockDays) > 0 ? ` · boost only for ${welcomeOffer.bonusLockDays}d` : ' · added to your balance'}
                </div>
              )}
              <label className="block text-[11px] font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5 text-amber-400" /> Referral Code <span className="text-[10px] text-zinc-500 font-normal">(optional)</span>
              </label>
              <div className="relative">
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Enter refer code (e.g. MRBEAST or #12)"
                  value={referralCode}
                  onChange={(e)=> setReferralCode(e.target.value.toUpperCase().replace(/[^A-Za-z0-9_#-]/g, '').slice(0, 20))}
                  className="w-full rounded-2xl border border-zinc-800 bg-zinc-950 pl-9 pr-3.5 py-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-amber-500 focus:outline-none font-mono"
                />
              </div>
              {referralCode && (
                refChecking ? (
                  <p className="text-[10px] text-zinc-500 mt-1 font-mono">checking code…</p>
                ) : refCheck && refCheck.resolves ? (
                  <div className="mt-1 space-y-0.5">
                    <p className="text-[10px] text-emerald-400/80 font-mono">
                      ✓ Code {refCheck.code} is valid{refCheck.referrerId ? ` — linked to User #${refCheck.referrerId}` : ''}
                    </p>
                    {refCheck.campaign && refCheck.campaign.valid && Number(refCheck.campaign.bonusPerUser) > 0 && (
                      <p className="text-[10px] font-mono text-amber-300">
                        🎁 {price(Number(refCheck.campaign.bonusPerUser))} join bonus
                        {Number(refCheck.campaign.bonusLockDays) > 0 ? ` · boost only for ${refCheck.campaign.bonusLockDays}d` : ' → added to your balance'}
                        {Number(refCheck.campaign.remainingSlots) > 0 ? ` · ${refCheck.campaign.remainingSlots} slots left` : ''}
                      </p>
                    )}
                    {refCheck.bonus && refCheck.bonus.active && (
                      <p className="text-[10px] font-mono text-amber-300">
                        🎁 {price(Number(refCheck.bonus.amount))} signup bonus
                        {refCheck.bonus.transferable ? '' : ' (boost only — cannot be sent out)'}
                      </p>
                    )}
                  </div>
                ) : refCheck && !refCheck.resolves && ((refCheck.bonus && refCheck.bonus.active) || (refCheck.campaign && refCheck.campaign.valid && Number(refCheck.campaign.bonusPerUser) > 0)) ? (
                  <div className="mt-1 space-y-0.5">
                    <p className="text-[10px] font-mono text-amber-300">
                      🎁 Code {refCheck.code} gives a {price(Number((refCheck.campaign && refCheck.campaign.valid ? refCheck.campaign.bonusPerUser : refCheck.bonus.amount) || 0))} signup bonus

                    </p>
                    <p className="text-[10px] font-mono text-zinc-500">no personal referrer on this code</p>
                  </div>
                ) : refCheck && !refCheck.resolves ? (
                  <p className="text-[10px] text-rose-400/90 mt-1 font-mono">
                    ✕ No user has the code {refCheck.code} — you can still sign up, but no referrer will be linked.
                  </p>
                ) : null
              )}
            </div>

            {signupError && (
              <p className="rounded-xl bg-red-950/40 border border-red-500/30 p-2.5 text-xs text-red-400">
                {signupError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSigningUp}
              className="w-full h-12 rounded-2xl bg-amber-500 text-xs font-bold text-zinc-950 hover:bg-amber-400 active:scale-[0.98] transition shadow-lg shadow-amber-500/20 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isSigningUp ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{requiresSignupEmailVerification(toGmail(signupEmail)) && !signupVerificationProof ? 'Sending verification code...' : 'Creating account...'}</span>
                </>
              ) : (
                <>
                  <span>Create Account</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
              </>
            )}
          </form>
        )}
      </div>

      {/* Forgot Password Modal */}
      {showForgot && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={()=> setShowForgot(false)}>
          <div onClick={e=> e.stopPropagation()} className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-400"/> {forgotStep==='EMAIL' ? 'Forgot Password' : 'Reset Password'}</h3>
              <button onClick={()=> setShowForgot(false)} className="rounded-xl p-1 text-zinc-500 hover:text-white cursor-pointer">✕</button>
            </div>
            {forgotMsg && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-300 flex items-center gap-2"><Check className="w-3.5 h-3.5"/>{forgotMsg}</div>}
            {forgotErr && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300 flex items-center gap-2"><AlertTriangle className="w-3.5 h-3.5"/>{forgotErr}</div>}
            {forgotStep==='EMAIL' ? (
              <form onSubmit={handleForgotRequest} className="space-y-3">
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-400 mb-1">Your email</label>
                  <div className="flex items-center rounded-xl border border-zinc-800 bg-zinc-950 focus-within:border-amber-500 overflow-hidden">
                    <input type="text" value={cleanLocal(forgotEmail)} onChange={e=> setForgotEmail(cleanLocal(e.target.value))} placeholder="abir567" className="flex-1 bg-transparent px-3.5 py-2.5 text-xs text-white placeholder-zinc-600 focus:outline-none"/>
                    <span className="pr-3.5 text-xs font-mono text-zinc-400 select-none">@gmail.com</span>
                  </div>
                </div>
                <button type="submit" disabled={forgotLoading} className="w-full rounded-xl bg-amber-500 py-2.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer">{forgotLoading? <Loader2 className="w-4 h-4 animate-spin"/>: <Mail className="w-4 h-4"/>} {forgotLoading?'Sending...':'Send Reset Code'}</button>
                <p className="text-[10px] text-zinc-500 text-center">Code sent to your email inbox. Check spam folder if not found.</p>
              </form>
            ) : (
              <form onSubmit={handleForgotReset} className="space-y-3">
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-400 mb-1">Verification code (6-digit)</label>
                  <input type="text" value={forgotCode} onChange={e=> setForgotCode(e.target.value)} placeholder="e.g. 123456" className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs font-mono text-white placeholder-zinc-600 focus:border-amber-500 focus:outline-none"/>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-400 mb-1">New password</label>
                  <input type="password" value={forgotNewPass} onChange={e=> setForgotNewPass(e.target.value)} placeholder="Min 4 characters" className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-white placeholder-zinc-600 focus:border-amber-500 focus:outline-none"/>
                </div>
                <button type="submit" disabled={forgotLoading} className="w-full rounded-xl bg-amber-500 py-2.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer">{forgotLoading? <Loader2 className="w-4 h-4 animate-spin"/>: <KeyRound className="w-4 h-4"/>} {forgotLoading?'Updating...':'Update Password'}</button>
                <button type="button" onClick={()=> { setForgotStep('EMAIL'); setForgotErr(''); setForgotMsg(''); }} className="w-full text-[11px] text-zinc-400 hover:text-white cursor-pointer">Back — resend code</button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
