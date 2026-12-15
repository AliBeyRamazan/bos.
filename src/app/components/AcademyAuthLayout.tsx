// Shared academy sign-in presentation. Keep this file identical in both academy applications.
import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react'
import { Eye, EyeOff, LogIn, RefreshCcw, type LucideIcon } from 'lucide-react'
import academyCampusOutline from '../../assets/academy-campus-outline.svg'

export const AUTH_FORM_CLASS = 'space-y-3.5 sm:space-y-4'
export const AUTH_LOGIN_DESCRIPTION = 'Hesab məlumatlarınızı daxil edin.'
interface AcademyAuthLayoutProps {
  logo: string
  title: string
  description: string
  features: Array<{ icon: LucideIcon; label: string }>
  academyName?: string
  ministryLine?: string
  systemName?: string
  loginTitle?: string
  loginDescription?: string
  titleId: string
  titleRef?: Ref<HTMLHeadingElement>
  notices?: ReactNode
  children: ReactNode
}

export function AcademyAuthLayout({
  logo,
  title,
  description,
  features,
  academyName = 'Polis Akademiyası',
  ministryLine = 'Azərbaycan Respublikası · Daxili İşlər Nazirliyi',
  systemName = title,
  loginTitle = 'Sistemə giriş',
  loginDescription = AUTH_LOGIN_DESCRIPTION,
  titleId,
  titleRef,
  notices,
  children,
}: AcademyAuthLayoutProps) {
  return (
    <main
      className="min-h-dvh bg-slate-50 font-sans"
      data-testid="login-screen"
      style={{
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"',
      }}
    >
      <div className="grid min-h-dvh lg:grid-cols-[0.95fr_1.05fr]">
        <section
          aria-label={academyName}
          data-auth-panel="branding"
          className="relative flex min-h-[210px] flex-col overflow-hidden bg-brand-deep px-5 py-5 text-white sm:px-8 sm:py-7 lg:min-h-dvh lg:px-12 lg:py-12 xl:px-20"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-10 hidden h-[40%] lg:block"
          >
            <img
              src={academyCampusOutline}
              alt=""
              className="h-full w-full object-contain object-bottom opacity-30"
              style={{
                maskImage:
                  'linear-gradient(to bottom, transparent, black 18%, black 82%, transparent)',
              }}
            />
          </div>
          <div className="relative flex items-center gap-3 sm:gap-4 lg:gap-5">
            <img
              src={logo}
              alt={`${academyName}: gerb`}
              className="h-12 w-12 shrink-0 object-contain sm:h-14 sm:w-14 lg:h-20 lg:w-20"
            />
            <div>
              <p className="hidden text-[10px] font-medium uppercase tracking-[0.16em] text-gold-light lg:block">
                {ministryLine}
              </p>
              <p className="text-lg font-semibold tracking-tight sm:text-xl lg:mt-1 lg:text-2xl">
                {academyName}
              </p>
              <p className="mt-0.5 text-xs text-slate-300 lg:hidden">
                {systemName}
              </p>
            </div>
          </div>
          <div className="relative mt-6 lg:mt-0 lg:flex lg:flex-1 lg:flex-col lg:justify-center lg:pb-36 lg:pt-12">
            <div className="mb-4 hidden h-1 w-12 rounded-full bg-gold lg:block" />
            <h1 className="text-2xl font-semibold leading-tight tracking-[-0.035em] sm:text-3xl lg:text-5xl xl:text-6xl">
              {title}
            </h1>
            <p className="mt-2 max-w-sm text-sm leading-6 text-slate-300 sm:text-base lg:mt-6 lg:text-lg lg:leading-8">
              {description}
            </p>
            <ul className="relative mt-5 hidden flex-wrap gap-x-5 gap-y-3 text-xs text-slate-200 lg:flex">
              {features.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-2">
                  <Icon size={16} aria-hidden="true" className="text-gold" />
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <p className="relative mt-auto hidden text-xs tracking-wide text-slate-300 lg:block">
            Akademiyanın daxili məlumat sistemi
          </p>
        </section>
        <section
          aria-labelledby={titleId}
          data-auth-panel="form"
          className="relative flex min-h-[calc(100dvh-210px)] items-center justify-center overflow-x-hidden overflow-y-auto bg-slate-50 px-3 py-5 sm:px-6 sm:py-8 lg:min-h-dvh lg:px-10 lg:py-10 xl:px-12"
        >
          <div className="relative w-full max-w-[560px]">
            <div
              data-auth-card=""
              className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 shadow-[0_24px_70px_-30px_rgba(15,23,42,0.24)] sm:p-6 lg:p-8"
            >
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-1 bg-gold"
              />
              <header>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-dark">
                  Daxili sistem
                </p>
                <h2
                  id={titleId}
                  ref={titleRef}
                  tabIndex={-1}
                  className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900 outline-hidden sm:text-2xl lg:mt-2 lg:text-[28px]"
                >
                  {loginTitle}
                </h2>
                <p className="mb-4 mt-1 text-sm leading-6 text-slate-600 sm:mb-5 lg:mt-2">
                  {loginDescription}
                </p>
              </header>
              {notices}
              {children}
            </div>
            <p className="mt-4 text-center text-[11px] tracking-wide text-slate-600">
              {ministryLine}
            </p>
          </div>
        </section>
      </div>
    </main>
  )
}

interface AcademyAuthFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'className'
> {
  id: string
  label: string
  icon: LucideIcon
  trailing?: ReactNode
}

export const AcademyAuthField = forwardRef<
  HTMLInputElement,
  AcademyAuthFieldProps
>(function AcademyAuthField(
  { id, label, icon: Icon, trailing, ...props },
  ref,
) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-semibold text-slate-800"
      >
        {label}
      </label>
      <div className="relative">
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand"
        />
        <input
          {...props}
          ref={ref}
          id={id}
          className={`h-11 w-full rounded-xl border border-input bg-white pl-10 text-sm text-slate-900 shadow-sm outline-hidden transition placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring sm:h-12 ${trailing ? 'pr-14' : 'pr-4'}`}
        />
        {trailing}
      </div>
    </div>
  )
})

export function AcademyAuthPasswordToggle({
  visible,
  onToggle,
  inputId,
}: {
  visible: boolean
  onToggle: () => void
  inputId: string
}) {
  const Icon = visible ? EyeOff : Eye
  return (
    <button
      type="button"
      aria-label={visible ? 'Şifrəni gizlət' : 'Şifrəni göstər'}
      aria-pressed={visible}
      aria-controls={inputId}
      onClick={onToggle}
      className="absolute inset-y-px right-px flex w-11 items-center justify-center rounded-r-[11px] text-meta transition-colors hover:bg-slate-50 hover:text-brand focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  )
}

export function AcademyAuthSubmit({
  busy,
  testId,
}: {
  busy: boolean
  testId?: string
}) {
  return (
    <button
      type="submit"
      data-testid={testId}
      disabled={busy}
      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-brand-hover active:bg-brand-deep disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-12"
    >
      {busy ? (
        <>
          <RefreshCcw
            aria-hidden="true"
            className="h-4 w-4 animate-spin text-live-on-dark"
          />
          Gözləyin...
        </>
      ) : (
        <>
          <LogIn aria-hidden="true" className="h-4 w-4" />
          Daxil ol
        </>
      )}
    </button>
  )
}

export function AcademyAuthHelp() {
  return (
    <p
      className="mx-auto mt-6 max-w-[400px] text-center text-xs leading-5 text-slate-600"
      data-testid="login-forgot"
    >
      Giriş məlumatlarınızı unutmusunuzsa, akademiyanın administratoruna
      müraciət edin.
    </p>
  )
}
