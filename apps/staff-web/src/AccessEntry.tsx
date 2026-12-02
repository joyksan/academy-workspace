import type { FormEventHandler, ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Brand } from './ui';

export function AccessEntry({ title, description, emailLabel, email, onEmailChange, busy, error, onSubmit, options, routes }: {
  title: string;
  description: string;
  emailLabel: string;
  email?: string;
  onEmailChange?: (value: string) => void;
  busy: boolean;
  error: string;
  onSubmit: FormEventHandler<HTMLFormElement>;
  options?: ReactNode;
  routes?: readonly { href: string; label: string }[];
}) {
  return <main className="login-page">
    <div className="login-wrap">
      <Brand />
      <section className="login-card" aria-labelledby="login-title">
        <h1 id="login-title">{title}</h1>
        <p id="login-description">{description}</p>
        <form onSubmit={onSubmit} aria-describedby="login-description" aria-busy={busy}>
          <label>{emailLabel}
            <input type="email" name="email" required autoComplete="username" value={email}
              onChange={onEmailChange && ((e) => onEmailChange(e.target.value))}/>
          </label>
          <label>비밀번호
            <input type="password" name="password" required autoComplete="current-password"/>
          </label>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? '로그인 중' : '로그인'}
            <ArrowRight size={16} aria-hidden />
          </button>
          <p role="alert" className="school-error login-feedback">{error}</p>
        </form>
        {options}
      </section>
      {routes?.length ? <nav className="login-routes" aria-label="다른 로그인 경로">
        {routes.map(({href,label}) => <a key={href} href={href}>{label}</a>)}
      </nav> : null}
    </div>
  </main>;
}
