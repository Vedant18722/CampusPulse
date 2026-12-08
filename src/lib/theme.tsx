import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

export type ThemePreference = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'campuspulse-theme';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredPreference(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore storage restriction
  }
  return 'system';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readStoredPreference());
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemDark());

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    preference === 'dark' || (preference === 'system' && systemDark) ? 'dark' : 'light';

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // ignore
    }
  }, [preference, resolvedTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolvedTheme,
      setPreference: (pref) => setPreferenceState(pref),
      toggleTheme: () =>
        setPreferenceState((prev) => {
          const currentlyDark = prev === 'dark' || (prev === 'system' && systemDark);
          return currentlyDark ? 'light' : 'dark';
        }),
    }),
    [preference, resolvedTheme, systemDark]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

export function ThemeToggle({
  variant = 'icon',
}: {
  variant?: 'icon' | 'segmented';
}) {
  const { preference, resolvedTheme, setPreference, toggleTheme } = useTheme();

  if (variant === 'segmented') {
    const options: {
      value: ThemePreference;
      label: string;
      Icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
    }[] = [
      { value: 'light', label: 'Light', Icon: Sun },
      { value: 'dark', label: 'Dark', Icon: Moon },
      { value: 'system', label: 'System', Icon: Monitor },
    ];
    return (
      <div
        role="group"
        aria-label="Theme selection"
        className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EDF2EF] dark:bg-[#101815] border border-[#DDE5E0] dark:border-[#26352E]"
      >
        {options.map(({ value, label, Icon }) => {
          const active = preference === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setPreference(value)}
              aria-pressed={active}
              title={`Switch to ${label} theme`}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-[#1F2D27] text-[#17231D] dark:text-[#F0F5F2] shadow-2xs'
                  : 'text-[#718078] dark:text-[#9EB0A6] hover:text-[#17231D] dark:hover:text-[#F0F5F2]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#DDE5E0] dark:border-[#26352E] bg-white dark:bg-[#18221D] text-[#17231D] dark:text-[#F0F5F2] hover:bg-[#E8F5EE] dark:hover:bg-[#1F2D27] hover:border-[#087B50]/40 transition-colors shrink-0"
    >
      {resolvedTheme === 'dark' ? (
        <Sun className="w-4 h-4 text-emerald-300" aria-hidden="true" />
      ) : (
        <Moon className="w-4 h-4 text-[#064E3B]" aria-hidden="true" />
      )}
    </button>
  );
}
