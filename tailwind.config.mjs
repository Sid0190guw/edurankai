/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Cormorant Garamond"', 'serif'],
        serif: ['"Instrument Serif"', 'serif'],
        sans: ['"Geist"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
        syne: ['"Syne"', 'sans-serif'],
        body: ['"DM Sans"', 'sans-serif']
      },
      colors: {
        ink: {
          DEFAULT: '#0E0B08',
          2: '#2E2520',
          soft: '#7A6F68'
        },
        cream: {
          DEFAULT: '#FAF8F5',
          2: '#F3EFE8',
          3: '#E9E3D9'
        },
        burn: {
          // Was #FF4F00, which is 3.1:1 on white: every text-burn line and every white label on a
          // bg-burn button failed WCAG AA. #BF3D00 is 5.4:1 on white and 4.7:1 on cream-2, and still
          // reads as the brand orange. The editorial system keeps #ff4f00 for marks, never for text.
          DEFAULT: '#BF3D00',
          2: '#FF7040',
          3: '#FF9870',
          pale: '#FFF3EE',
          dim: '#FFD4BC'
        },
        gold: {
          DEFAULT: '#C49A00',
          bg: '#FFFBEA',
          border: '#EDD96A',
          deep: '#8B6D00'
        },
        leaf: {
          DEFAULT: '#1A6B35',
          bg: '#EBF5EF',
          border: '#B2DCBF'
        },
        sky: {
          DEFAULT: '#1045BB',
          bg: '#EBF0FF',
          border: '#B0C4F8'
        },
        plum: {
          DEFAULT: '#6B1FBE',
          bg: '#F2EAFF',
          border: '#D4B5F5'
        },
        teal: {
          DEFAULT: '#0B6B6B',
          bg: '#E4F4F4',
          border: '#9DD4D4'
        }
      },
      letterSpacing: {
        tightest: '-0.04em',
        hero: '-0.045em'
      },
      animation: {
        'pulse-slow': 'pulse 2.2s ease-in-out infinite',
        'fade-up': 'fadeUp 0.6s ease both'
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(18px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        }
      }
    }
  },
  plugins: []
};
