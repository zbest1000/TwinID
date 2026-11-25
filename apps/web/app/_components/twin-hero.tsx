'use client';

import * as React from 'react';
import Link from 'next/link';
import { buttonClasses } from '../../components/ui/button';
import { cn } from '../../lib/utils';
import band from '../../components/dark-band.module.css';
import styles from './twin-hero.module.css';

const s = styles as Record<string, string>;

/*
 * Landing hero: a person and their digital twin — the copy of them the internet has
 * pieced together from scattered data. Generated artwork (not a scan): the far side
 * of the face is a glowing mesh, with data streams trailing off to the left.
 *
 * The server renders the finished frame. The entrance sequence is pure CSS gated by
 * html[data-motion] (see twin-hero.module.css for the timeline); this component only
 * runs the quiet idle afterwards — a pulse along each line and a slow crossfade
 * between four people ("anyone has a twin") — and pauses it whenever the hero is
 * off-screen or the tab is hidden. Everything visual is decorative (aria-hidden):
 * screen readers get the headline, copy and links only.
 */

const PORTRAITS = [1, 2, 3, 4] as const;
const SIZES = '(min-width: 1024px) min(88vw, 1440px), min(calc(100vw + 280px), 1180px)';
const srcSet = (n: number) => `/twin/portrait-${n}-960.webp 960w, /twin/portrait-${n}-1672.webp 1672w`;

/** When the CSS sequence is over (last glow ends at 3150ms). */
const SEQUENCE_MS = 3300;
const CROSSFADE_EVERY_MS = 8000;

type IconName = 'mail' | 'phone' | 'search' | 'home' | 'key' | 'list' | 'people';

interface CardSpec {
  label: string;
  detail: string;
  icon: IconName;
  /** The card's port (right edge, vertical centre), in % of the stage. */
  x: number;
  y: number;
  /** Where its line lands, in % of the stage (the hair, where the art's streams enter). */
  tx: number;
  ty: number;
}

/* Desktop (≥1024px): six cards on a gentle arc echoing the converging streams.
   x/y = the card's port (right edge, vertical centre); tx/ty = where its line lands,
   in the hair where the artwork's own streams enter — never on the face. */
const WIDE: CardSpec[] = [
  { label: 'Email addresses', detail: '3 found', icon: 'mail', x: 51, y: 22, tx: 58.5, ty: 21.5 },
  { label: 'People-search sites', detail: 'Listed on 12 sites', icon: 'search', x: 48.5, y: 32.5, tx: 56.5, ty: 31 },
  { label: 'Home addresses', detail: '1 current, 2 past', icon: 'home', x: 47.5, y: 43, tx: 55.5, ty: 40 },
  { label: 'Passwords in breaches', detail: 'Seen in 2 breaches', icon: 'key', x: 47.5, y: 53.5, tx: 55, ty: 55.5 },
  { label: 'Data broker listings', detail: 'On 9 broker sites', icon: 'list', x: 48.5, y: 64, tx: 56.5, ty: 64 },
  { label: 'Relatives', detail: '4 names linked to you', icon: 'people', x: 51, y: 74.5, tx: 59, ty: 72 },
];

/* Below 1024px: three cards (short labels) over the lower-left of the portrait band. */
const NARROW: CardSpec[] = [
  { label: 'Email addresses', detail: '3 found', icon: 'mail', x: 53, y: 30, tx: 58.5, ty: 25 },
  { label: 'Phone numbers', detail: '2 found', icon: 'phone', x: 52, y: 46, tx: 56.5, ty: 36 },
  { label: 'Home addresses', detail: '1 current, 2 past', icon: 'home', x: 53, y: 62, tx: 57.5, ty: 64 },
];

const VB_W = 1672;
const VB_H = 942;

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    mail: (
      <>
        <rect x="3" y="5.5" width="18" height="13" rx="2" />
        <path d="M3.5 7l8.5 6 8.5-6" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6" />
        <path d="M15 15l5 5" />
        <circle cx="10.5" cy="9" r="1.8" />
        <path d="M7.4 13.4a3.6 3.6 0 0 1 6.2 0" />
      </>
    ),
    phone: (
      <path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z" />
    ),
    home: <path d="M4 11l8-6.5 8 6.5M6 9.5V19h12V9.5M10 19v-5h4v5" />,
    key: (
      <>
        <circle cx="8" cy="12" r="3.5" />
        <path d="M11.5 12H20M17 12v3M14.5 12v2" />
      </>
    ),
    list: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="M8 9h8M8 12h8M8 15h5" />
      </>
    ),
    people: (
      <>
        <circle cx="9" cy="9" r="3" />
        <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
        <circle cx="16.5" cy="8.5" r="2.4" />
        <path d="M15.5 13.2a4.6 4.6 0 0 1 5.5 4.8" />
      </>
    ),
  };
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function curve(c: CardSpec) {
  const x0 = (c.x / 100) * VB_W;
  const y0 = (c.y / 100) * VB_H;
  const x1 = (c.tx / 100) * VB_W;
  const y1 = (c.ty / 100) * VB_H;
  const mx = x0 + (x1 - x0) * 0.55;
  return { d: `M${x0.toFixed(1)} ${y0.toFixed(1)} C${mx.toFixed(1)} ${y0.toFixed(1)} ${mx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`, x1, y1 };
}

function Lines({ cards, className }: { cards: CardSpec[]; className?: string }) {
  return (
    <svg className={cn(s.lines, className)} viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none">
      {cards.map((c, i) => {
        const { d, x1, y1 } = curve(c);
        const style = { '--i': i } as React.CSSProperties;
        return (
          <g key={c.label} style={style}>
            <path d={d} pathLength={1} className={s.line} />
            <path d={d} pathLength={1} className={s.pulse} />
            <circle cx={x1} cy={y1} r={9} className={s.nodeHalo} />
            <circle cx={x1} cy={y1} r={3.2} className={s.node} />
          </g>
        );
      })}
    </svg>
  );
}

function Cards({ cards, className }: { cards: CardSpec[]; className?: string }) {
  return (
    <>
      {cards.map((c, i) => (
        <div key={c.label} className={cn(s.card, className)} style={{ '--x': c.x, '--y': c.y, '--i': i } as React.CSSProperties}>
          <span className={s.cardIcon}>
            <Icon name={c.icon} />
          </span>
          <span className={s.cardText}>
            <span className={s.cardLabel}>{c.label}</span>
            <span className={s.cardDetail}>{c.detail}</span>
          </span>
        </div>
      ))}
    </>
  );
}

const READY_SCRIPT = `(function(){var d=document.documentElement,done=false;function go(){if(done)return;done=true;d.setAttribute('data-twin-ready','')}var i=document.querySelector('img[data-twin-first]');if(!i||(i.complete&&i.naturalWidth))return go();i.addEventListener('load',go);i.addEventListener('error',go);setTimeout(go,2500)})();`;

export function TwinHero() {
  const rootRef = React.useRef<HTMLElement>(null);
  const [idle, setIdle] = React.useState<'off' | 'run' | 'paused'>('off');
  const [loadRest, setLoadRest] = React.useState(false);
  const [loaded, setLoaded] = React.useState<Record<number, boolean>>({ 1: true });
  const [active, setActive] = React.useState(0);

  // Start the idle once the entrance is over; pause it off-screen or in a hidden tab.
  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduce.matches) return;

    let onScreen = true;
    let started = false;
    const apply = () => {
      if (!started) return;
      setIdle(onScreen && document.visibilityState === 'visible' && !reduce.matches ? 'run' : 'paused');
    };
    const t = window.setTimeout(() => {
      started = true;
      setLoadRest(true);
      apply();
    }, SEQUENCE_MS);

    const io = new IntersectionObserver(
      ([entry]) => {
        onScreen = entry?.isIntersecting ?? true;
        apply();
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    document.addEventListener('visibilitychange', apply);
    const onReduce = () => {
      if (reduce.matches) {
        setIdle('off');
        setActive(0);
      } else apply();
    };
    reduce.addEventListener('change', onReduce);
    return () => {
      window.clearTimeout(t);
      io.disconnect();
      document.removeEventListener('visibilitychange', apply);
      reduce.removeEventListener('change', onReduce);
    };
  }, []);

  // Crossfade to the next person every 8s, only while running and once it has loaded.
  React.useEffect(() => {
    if (idle !== 'run') return;
    const id = window.setInterval(() => {
      setActive((cur) => {
        for (let step = 1; step < PORTRAITS.length; step++) {
          const next = (cur + step) % PORTRAITS.length;
          if (loaded[next + 1]) return next;
        }
        return cur;
      });
    }, CROSSFADE_EVERY_MS);
    return () => window.clearInterval(id);
  }, [idle, loaded]);

  return (
    <section
      ref={rootRef}
      aria-labelledby="hero-title"
      data-idle={idle}
      className={cn('border-b border-border', band.darkBand, s.hero)}
    >
      <div className={s.band} aria-hidden="true">
        <div className={s.stage}>
          <div className={s.photos}>
            {PORTRAITS.map((n, i) => {
              const first = n === 1;
              if (!first && !loadRest) return null;
              return (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={n}
                  src={`/twin/portrait-${n}-960.webp`}
                  srcSet={srcSet(n)}
                  sizes={SIZES}
                  alt=""
                  width={1672}
                  height={942}
                  decoding="async"
                  fetchPriority={first ? 'high' : 'low'}
                  data-twin-first={first ? '' : undefined}
                  loading={first ? 'eager' : 'lazy'}
                  onLoad={first ? undefined : () => setLoaded((l) => ({ ...l, [n]: true }))}
                  className={s.photo}
                  data-active={i === active ? 'true' : 'false'}
                />
              );
            })}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/twin/portrait-1-960.webp" srcSet={srcSet(1)} sizes={SIZES} alt="" width={1672} height={942} decoding="async" className={s.glow} />
          </div>
          <div className={s.shade} />
          <Lines cards={WIDE} className={s.linesWide} />
          <Lines cards={NARROW} className={s.linesNarrow} />
          <Cards cards={WIDE} className={s.cardWide} />
          <Cards cards={NARROW} className={s.cardNarrow} />
          <span className={cn(s.tag, s.tagWide)} style={{ '--x': WIDE[0]!.x, '--y': WIDE[0]!.y } as React.CSSProperties}>
            Example data
          </span>
          <span className={cn(s.tag, s.tagNarrow)} style={{ '--x': NARROW[0]!.x, '--y': NARROW[0]!.y } as React.CSSProperties}>
            Example data
          </span>
        </div>
        {/* Holds the opening sequence until the first portrait has arrived, so the cards
            never play over an empty space on a slow connection (gives up after 2.5s). */}
        <script dangerouslySetInnerHTML={{ __html: READY_SCRIPT }} />
      </div>

      <div className="relative mx-auto -mt-16 max-w-6xl px-4 pb-14 sm:-mt-20 sm:px-6 lg:mt-0 lg:flex lg:min-h-[min(780px,calc(100svh-56px))] lg:items-center lg:py-20">
        <div className="min-w-0 max-w-xl lg:max-w-[24.5rem] xl:max-w-[32rem]">
          <p className="label-caps">Your digital footprint, under your control</p>
          <h1
            id="hero-title"
            className="mt-4 text-[36px] font-semibold leading-[40px] tracking-[-0.03em] text-foreground sm:text-[48px] sm:leading-[52px] lg:text-[42px] lg:leading-[46px] xl:text-[54px] xl:leading-[58px]"
          >
            See what the internet knows about you.{' '}
            <span className="text-muted-foreground">Decide what is really you.</span>
          </h1>
          <p className="mt-6 text-base leading-7 text-muted-foreground">
            TwinID finds where your details show up, tells you how sure it is that each result is
            you, sends removal requests you approve, and re-checks every page so you have proof of
            what changed.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/register" className={buttonClasses('primary', 'lg', 'px-5')}>
              Start with a free scan
            </Link>
            <Link href="/login" className={buttonClasses('outline', 'lg', 'px-5')}>
              Explore the demo
            </Link>
          </div>
          <p className="mt-3 text-xs text-subtle-foreground">Free to look. No card needed. Available to US residents.</p>

          <p className="mt-10 border-l-2 border-primary pl-4 text-sm leading-6 text-foreground">
            We don&rsquo;t promise to make you vanish from the internet.{' '}
            <span className="text-muted-foreground">We promise visibility, control, evidence, and verification.</span>
          </p>
          <p className="mt-4 text-xs text-subtle-foreground">
            Your digital twin: the version of you the internet has pieced together from scattered data.
          </p>
        </div>
      </div>
    </section>
  );
}
