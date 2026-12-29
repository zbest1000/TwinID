'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AuthShell, fieldErrors } from '../../components/auth-shell';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { Alert } from '../../components/ui/alert';
import { Checkbox } from '../../components/ui/checkbox';
import { api, ApiError, type CurrentUser } from '../../lib/api';
import { PasswordRequirements, passwordProblem } from '../_components/password-requirements';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AGE_ERROR = 'Confirm that you are 18 or older to create an account.';

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<{ title?: string; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const ageRef = useRef<HTMLInputElement>(null);

  function clear(field: string) {
    if (errors[field]) setErrors((x) => ({ ...x, [field]: '' }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const v: Record<string, string> = {};
    if (!email.trim()) v.email = 'Enter your email address.';
    else if (!EMAIL_RE.test(email.trim())) v.email = 'Enter an email address like name@example.com.';
    const pw = passwordProblem(password);
    if (pw) v.password = pw;
    if (!ageConfirmed) v.ageConfirmed = AGE_ERROR;
    setErrors(v);
    if (Object.keys(v).length) {
      setFormError({ text: 'Check the highlighted fields and try again.' });
      (v.email ? emailRef : v.password ? passwordRef : ageRef).current?.focus();
      return;
    }

    setLoading(true);
    try {
      await api.post<CurrentUser>('/auth/register', {
        email: email.trim(),
        password,
        displayName: displayName.trim() || undefined,
        countryCode: 'US',
        ageConfirmed: true,
      });
      router.push('/app');
    } catch (err) {
      setLoading(false);
      if (err instanceof ApiError) {
        const fe = fieldErrors(err.details);
        setErrors(fe);
        if (err.code === 'signup_geo_blocked') {
          setFormError({ title: 'Not available in your region yet', text: err.message });
        } else {
          setFormError({ text: Object.keys(fe).length ? 'Check the highlighted fields and try again.' : err.message });
        }
      } else {
        setFormError({ text: 'We could not reach TwinID. Check your connection and try again.' });
      }
    }
  }

  return (
    <AuthShell
      title="Create your account"
      description="Free to look. You choose what we search for, and nothing is sent without your approval."
      footer={
        <>
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate aria-label="Create your account">
        {formError && (
          <Alert tone="error" title={formError.title}>
            {formError.text}
          </Alert>
        )}
        <Field
          ref={emailRef}
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            clear('email');
          }}
          hint="We send a link to confirm it before your first scan."
          error={errors.email || undefined}
        />
        <div className="space-y-2">
          <Field
            ref={passwordRef}
            id="password"
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clear('password');
            }}
            aria-describedby={errors.password ? 'password-error password-reqs' : 'password-reqs'}
            error={errors.password || undefined}
          />
          <PasswordRequirements id="password-reqs" password={password} />
        </div>
        <Field
          id="displayName"
          label="What should we call you? (optional)"
          autoComplete="given-name"
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
            clear('displayName');
          }}
          hint="Only used to greet you. It is not added to any search."
          error={errors.displayName || undefined}
        />
        <div className="space-y-1.5">
          <label
            htmlFor="ageConfirmed"
            className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground sm:min-h-0"
          >
            <Checkbox
              ref={ageRef}
              id="ageConfirmed"
              name="ageConfirmed"
              required
              checked={ageConfirmed}
              aria-invalid={errors.ageConfirmed ? true : undefined}
              aria-describedby={errors.ageConfirmed ? 'ageConfirmed-error' : undefined}
              onChange={(e) => {
                setAgeConfirmed(e.target.checked);
                if (e.target.checked) clear('ageConfirmed');
              }}
            />
            I am 18 or older
          </label>
          {errors.ageConfirmed && (
            <p id="ageConfirmed-error" className="flex items-start gap-1.5 text-xs font-medium text-critical">
              <span aria-hidden className="text-[9px] leading-4">◆</span>
              {errors.ageConfirmed}
            </p>
          )}
        </div>
        <Button type="submit" size="lg" className="w-full" loading={loading}>
          Create account
        </Button>
        <p className="text-xs leading-5 text-subtle-foreground">
          By creating an account you agree to the{' '}
          <Link href="/terms" className="font-medium text-primary hover:underline">
            Terms
          </Link>{' '}
          and acknowledge the{' '}
          <Link href="/privacy" className="font-medium text-primary hover:underline">
            Privacy Policy
          </Link>
          . TwinID is available to US residents aged 18 and over. We never sell your data, and you can delete your account
          from Security at any time.
        </p>
      </form>
    </AuthShell>
  );
}
