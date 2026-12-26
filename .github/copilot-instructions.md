# Copilot Instructions for alexballera.github.io
## Preferences
- Responde siempre en español

## Project Overview
- This is a personal portfolio site for Alex Ballera, built with Astro (v5+), Preact, and TailwindCSS.
- The site is statically generated (SSG) and deployed to GitHub Pages with a custom domain.
- Multi-language support (ES/EN) is implemented natively, with content and navigation adapting to the current language context.
- The project structure is modular: `src/components` (UI, blog, portfolio), `src/layouts`, `src/pages` (Spanish at the root, English under `en/`), and `src/i18n` for translations.

## Key Patterns & Conventions
- **Routing:** Spanish (default language, `prefixDefaultLocale: false`) is served at the root without prefix, from `/src/pages/` (e.g., `/about-me.md` → `/about-me`). English lives under `/src/pages/en/` (e.g., `/en/about-me.md` → `/en/about-me`). There is no `/es` route. Build links with `useTranslatedPath(lang)` from `src/i18n/utils.ts`; filter content by language with `isUrlInLang`. See `src/components/layout/Navigation.astro` for dynamic menu logic.
- **Internationalization:** Use `getLangFromUrl` and `useTranslations` from `src/i18n/utils.ts` to access translations. UI text keys are in `src/i18n/ui.ts`.
- **Content:** Blog posts and portfolio projects are Markdown files in their respective language folders. Static data (profile, etc.) is in `src/content/staticData`.
- **Styling:** TailwindCSS is the primary styling system. Use utility classes and avoid custom CSS unless necessary.
- **Images:** Use optimized WebP images in `public/images/`. Project images are in `public/images/projects/`.

## Developer Workflows
- **Local development:**
  - `npm install` to set up dependencies
  - `npm run dev` to start Astro locally (default: http://localhost:4321)
  - Use Docker for isolated development: `./docker-dev.sh start`
  - Preferir Docker para mantener entorno consistente; evitar usar directamente `npm`/`yarn` fuera del contenedor salvo tareas puntuales de mantenimiento.
- **Build & Preview:**
  - `npm run build` for production build
  - `npm run preview` to serve the built site locally
- **Deployment:**
  - Automatic via GitHub Actions on push to `master`
  - Custom domain set via `public/CNAME`

## Project-Specific Notes
- **Do not hardcode language prefixes**; always derive from context for navigation and content links.
- **Do not remove or rename blog templates** unless explicitly requested; some are used as documentation or future templates.
- **Portfolio projects** are Markdown files in both `src/pages/portfolio/` (Spanish) and `src/pages/en/portfolio/` (English).
- **Critical config files:** `astro.config.mjs`, `tsconfig.json`, `docker-compose.yml`, `docker-dev.sh`, `Dockerfile`.
- **SEO/Analytics:** Sitemap and RSS are auto-generated; meta tags are managed in layouts/components.

## Examples
- To add a new portfolio project: create `src/pages/portfolio/{project}.md` (Spanish) and `src/pages/en/portfolio/{project}.md` (English).
- To add a new translation: update `src/i18n/ui.ts` and use the key via `useTranslations`.
- To update navigation: edit `src/components/layout/Navigation.astro` and ensure all paths are language-aware.

---
For further details, see `README.md` and code comments in key files.
