import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        ground: "hsl(var(--ground) / <alpha-value>)",
        well: "hsl(var(--well) / <alpha-value>)",
        panel: "hsl(var(--panel) / <alpha-value>)",
        "panel-2": "hsl(var(--panel-2) / <alpha-value>)",
        ink: "hsl(var(--ink) / <alpha-value>)",
        "ink-dim": "hsl(var(--ink-dim) / <alpha-value>)",
        "ink-faint": "hsl(var(--ink-faint) / <alpha-value>)",
        rule: "hsl(var(--rule) / <alpha-value>)",
        "rule-soft": "hsl(var(--rule-soft) / <alpha-value>)",
        ochre: {
          DEFAULT: "hsl(var(--ochre) / <alpha-value>)",
          bright: "hsl(var(--ochre-bright) / <alpha-value>)",
        },
        iron: "hsl(var(--iron) / <alpha-value>)",
        verd: "hsl(var(--verd) / <alpha-value>)",
        silt: "hsl(var(--silt) / <alpha-value>)",
        warn: "hsl(var(--warn) / <alpha-value>)",
        "on-accent": "hsl(var(--on-accent) / <alpha-value>)",
        // Legacy semantic names, remapped onto the core-log palette so any
        // surviving token usage keeps a coherent surface.
        background: "hsl(var(--ground) / <alpha-value>)",
        foreground: "hsl(var(--ink) / <alpha-value>)",
        card: "hsl(var(--panel) / <alpha-value>)",
        "card-foreground": "hsl(var(--ink) / <alpha-value>)",
        border: "hsl(var(--rule) / <alpha-value>)",
        muted: "hsl(var(--panel-2) / <alpha-value>)",
        "muted-foreground": "hsl(var(--ink-dim) / <alpha-value>)",
        primary: {
          DEFAULT: "hsl(var(--ochre) / <alpha-value>)",
          foreground: "hsl(var(--ground) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "hsl(var(--panel-2) / <alpha-value>)",
          foreground: "hsl(var(--ink) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "hsl(var(--ochre) / <alpha-value>)",
          foreground: "hsl(var(--ground) / <alpha-value>)",
        },
      },
      borderRadius: {
        none: "0px",
        sm: "3px",
        DEFAULT: "4px",
        md: "4px",
        lg: "5px",
        xl: "6px",
        "2xl": "8px",
        "3xl": "10px",
      },
      fontFamily: {
        sans: [
          "Archivo",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "ui-monospace",
          "SFMono-Regular",
          "SF Mono",
          "Menlo",
          "Consolas",
          "Liberation Mono",
          "monospace",
        ],
      },
      fontSize: {
        "2xs": ["0.625rem", { lineHeight: "0.875rem" }],
        "3xs": ["0.5625rem", { lineHeight: "0.75rem" }],
      },
      letterSpacing: {
        label: "0.13em",
        wide: "0.06em",
      },
      boxShadow: {
        bed: "0 1px 0 0 hsl(var(--rule) / 0.9), 0 18px 40px -28px hsl(200 40% 2% / 0.9)",
        lift: "0 10px 24px -18px hsl(0 0% 0% / 0.9)",
      },
      keyframes: {
        settle: {
          "0%": { opacity: "0", transform: "translateY(4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        trace: {
          "0%": { transform: "scaleX(0)", transformOrigin: "left" },
          "100%": { transform: "scaleX(1)", transformOrigin: "left" },
        },
      },
      animation: {
        settle: "settle 420ms cubic-bezier(0.16, 1, 0.3, 1) both",
        trace: "trace 700ms cubic-bezier(0.16, 1, 0.3, 1) both",
        fadeIn: "settle 320ms cubic-bezier(0.16, 1, 0.3, 1) both",
      },
    },
  },
  plugins: [],
};
export default config;
