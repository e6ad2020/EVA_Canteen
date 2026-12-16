<div align="center">

  <img src="flutter_app/assets/images/logo.png" alt="EVA Canteen Logo" width="160" />

  <h1>EVA Canteen</h1>

  <p>
    <strong>Real-Time Bilingual School Canteen Ordering, Live Pickup Pass & Kitchen Display System</strong>
    <br />
    Cross-platform <strong>Flutter</strong> app (Android, iOS & Wasm Web) powered by <strong>Node.js 22</strong>, <strong>TypeScript</strong>, <strong>Fastify 5</strong>, <strong>PostgreSQL & Drizzle ORM</strong>, <strong>Supabase Storage</strong>, <strong>WebSockets</strong>, and <strong>Firebase Cloud Messaging (HTTP v1)</strong>.
  </p>

  <p>
    <a href="#-live-demos">Live Demos</a> •
    <a href="#-user-experience">User Experience</a> •
    <a href="#-signature-themes">Themes</a> •
    <a href="#-kitchen-display-system-kds">Admin KDS</a> •
    <a href="#-architecture">Architecture</a> •
    <a href="#-quick-start">Quick Start</a> •
    <a href="#-download-releases">Downloads</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Flutter-02569B?style=for-the-badge&logo=flutter&logoColor=white" alt="Flutter" />
    <img src="https://img.shields.io/badge/WebAssembly-654FF0?style=for-the-badge&logo=webassembly&logoColor=white" alt="WebAssembly" />
    <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Fastify_5-000000?style=for-the-badge&logo=fastify&logoColor=white" alt="Fastify 5" />
    <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL" />
    <img src="https://img.shields.io/badge/Drizzle_ORM-C5F74F?style=for-the-badge&logo=drizzle&logoColor=black" alt="Drizzle ORM" />
    <img src="https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
    <img src="https://img.shields.io/badge/Firebase_FCM-DD2C00?style=for-the-badge&logo=firebase&logoColor=white" alt="Firebase FCM" />
    <img src="https://img.shields.io/badge/License-GPLv3-blue?style=for-the-badge" alt="GPLv3 License" />
  </p>

  <p>
    <a href="https://github.com/e6ad2020/EVA_Canteen/releases/latest">
      <img src="https://img.shields.io/badge/Download_Android_APK-v2.0.1_(v8a_%C2%B7_v7a_%C2%B7_Universal)-10B981?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK v2.0.1" />
    </a>
  </p>

</div>

---

## 🎬 Live Demos

<div align="center">
  <table>
    <tr>
      <td align="center" width="50%">
        <img src="docs/media/splash_demo.gif" alt="Kinetic 3-Layer Light Blue Splash Animation" width="300" />
        <br />
        <strong>Kinetic 3-Layer Splash Screen</strong>
        <br />
        <sub>Orbital swoosh launch, halo ripple, starburst & glossy sheen on the Light Blue default theme (tap to skip).</sub>
      </td>
      <td align="center" width="50%">
        <img src="docs/media/menu_demo.gif" alt="Menu Category Wave Transitions and Live Theme Switching" width="300" />
        <br />
        <strong>Staggered Wave Navigation & Live Themes</strong>
        <br />
        <sub>120fps single-layer GPU category transitions and instant switching across Moon, Light Blue & Light Red.</sub>
      </td>
    </tr>
  </table>
</div>

---

## 📱 User Experience

<div align="center">
  <img src="docs/media/user_showcase.png" alt="EVA Canteen User Experience Showcase: Light Blue Menu, Live Pickup Pass, and Arabic RTL" width="100%" />
</div>

<br />

- **Interactive Menu & Smart Combos:** Browse categorized items with live/unlimited inventory counts, low-stock badges, server-verified pricing quotes (`POST /api/v1/orders/quote`), automatic percentage-off bundle discounts, and a floating checkout dock above the adaptive navbar.
- **Live Pickup Pass (`#NNN` + `ORD-YYMMDD-NNN`):** Every order receives a high-contrast daily pickup code (`#001`, `#002`) paired with a compact date-stamped reference (`ORD-261216-002`), deterministic ticket barcode, animated 3-stage progress stepper (`Received` → `Preparing` → `Ready`), self-service pending order cancellation with automatic wallet refund, and 1-tap reorder.
- **Background & Foreground Order-Ready Notifications:** Powered by **Firebase Cloud Messaging (HTTP v1)** + `flutter_local_notifications` + live `/ws/v1` WebSockets. Students receive localized EN/AR push alerts outside the app when their order is ready, with deep-linking straight to the pinned ticket and automatic deduplication.
- **Full Bilingual English & Arabic (RTL):** Seamless instant switching between English (`Nunito`) and Arabic (`Cairo`) from the Login top bar (aligned beside the canteen status badge) or Settings, complete with RTL-mirrored layouts, localized currency formatting, and mirrored lunar sky artwork.
- **Secure Auth, Guest Mode & Student Wallet:** JWT access/refresh token rotation (`jose` + `scrypt`), role-based access (`student`, `staff`, `admin`), guest browsing without registration, and student wallet balance & transaction history.
- **Zero-Reload Media Pipeline & Adaptive Nav:** Server-side `sharp` WebP transcoding and metadata stripping backed by Supabase Storage (or local disk in dev), paired with a 14-day disk + quantized RAM image cache and a jelly-physics floating navigation bar (*Hide on scroll*, *Always show*, or *Icons only*).

---

## 🎨 Signature Themes

<div align="center">
  <img src="docs/media/themes_trio.png" alt="EVA Canteen Themes: Light Blue, Light Red, and Moon" width="100%" />
</div>

<br />

EVA Canteen ships with **8 curated themes** across Light and Dark modes — headlined by **3 signature themes** with custom backgrounds and bespoke logo palettes:

| Theme | Aesthetic | Signature Details |
| :--- | :--- | :--- |
| **🌙 Moon (`القمر`)** | Lunar Obsidian & Silver Moonlight | Procedural midnight sky, sculpted RTL-mirrored crescent moon with lunar maria, gossamer constellations, 5 softly twinkling hero stars, silver rim-lit obsidian cards, custom crescent swatch, and a curated **Lunar Mist** daylight fallback. |
| **💙 Light Blue (`أزرق فاتح`)** | Illustrated Sapphire Porcelain | Hand-illustrated food line-art wallpaper, crisp translucent porcelain cards, sapphire accents (`#0D47A1`), and cyan/indigo emblem. |
| **❤️ Light Red (`أحمر فاتح`)** | Illustrated Crimson Porcelain | Crimson illustrated wallpaper, warm rose borders, coral-gold accents (`#B71C1C`), and coral/gold emblem. |
| **Additional Presets** | Light & Dark Modes | **Cobalt**, **Emerald**, **Violet**, **Amber**, and **Monochrome** — each with optional subtle architectural dot backdrop. |

---

## 🖥️ Kitchen Display System (KDS)

<div align="center">
  <img src="docs/media/admin_kds.png" alt="EVA Canteen Admin Kitchen Display System Kanban Board" width="100%" />
</div>

<br />

- **Live Kanban KDS & Archive:** Real-time WebSocket order tickets grouped by `Received` and `Preparing`, plus a filterable Archive (`Delivered` & `Cancelled`, date picker) showing `#NNN` pickup badges, `ORD-YYMMDD-NNN` order codes, elapsed prep timers, payment badges (`Wallet`, `Card`, `Cash`), search by `#number` / order code / student email, and role-scoped `staff` vs `admin` permissions.
- **Catalog Studio:** Menu-matched 2-column/4-column grid with 2D drag-and-drop ranking, 1-tap rank nudges, bilingual product/category editors, automatic WebP image uploads (`POST /api/v1/admin/media/products`), stock controls, and bundle deal management.
- **Operations & Student Wallets:** Live canteen open/close toggle, accepted payment method controls, bilingual CMS translation editor, idempotent student wallet credits/debits, and dry-run/live JSON catalog import & export.
- **Live Sales Analytics:** Cairo-timezone (`Africa/Cairo`) interactive `fl_chart` revenue charts, order volume trends, average order value, and top-selling item breakdowns.

---

## 🏗 Architecture

The Flutter client communicates exclusively with the Fastify REST (`/api/v1`) and WebSocket (`/ws/v1`) API and loads processed WebP product thumbnails from Supabase Storage public URLs — all auth, RBAC, pricing, idempotency, and DB mutations happen server-side.

```mermaid
flowchart LR
    subgraph Clients["Flutter v2 Clients (Single Codebase)"]
        A["Android APK (v8a · v7a · Universal)"]
        I["iOS App"]
        W["Flutter Web (Wasm)"]
    end

    subgraph Backend["Fastify 5 API (Node.js 22 + TypeScript on Render)"]
        API["REST API (/api/v1 & sharp WebP Uploader)"]
        WS["WebSocket Hub (/ws/v1)"]
        PUSH["FCM HTTP v1 Push Service"]
    end

    DB[("PostgreSQL (Drizzle ORM / Supabase RLS)")]
    STORAGE[("Supabase Storage (product-images WebP)")]
    FCM["Firebase Cloud Messaging"]

    Clients <-->|"JSON / JWT + Idempotency-Key"| API
    Clients <-->|"Real-Time Orders & Menu Sync"| WS
    API -->|"Drizzle ORM Transactions"| DB
    WS -->|"Pub/Sub Events"| API
    API -->|"Service Role WebP Upload"| STORAGE
    STORAGE -.->|"Public CDN Images"| Clients
    API -->|"Order Ready Event"| PUSH
    PUSH -->|"OAuth2 HTTP v1"| FCM
    FCM -->|"Background Push"| Clients
```

---

## 🛠 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Client UI** | Flutter (Dart `3.14+`), `material_ui`, Riverpod (`flutter_riverpod`), `go_router`, `fl_chart`, `flutter_secure_storage` |
| **Media & Caching** | `cached_network_image`, `flutter_cache_manager`, quantized RAM `ResizeImage`, server-side `sharp` (`image/webp` up to 5 MiB) |
| **Push Notifications** | `firebase_core`, `firebase_messaging`, `flutter_local_notifications`, `firebase-admin` (FCM HTTP v1) |
| **Backend API** | Node.js `22+`, TypeScript `5.9`, Fastify `5`, Zod `4`, `@fastify/swagger` (OpenAPI 3.1), `ws` WebSockets, Pino |
| **Database & Storage** | PostgreSQL (`16+` / Supabase PostgreSQL `17` with default-deny RLS), Drizzle ORM (`drizzle-kit`), Supabase Storage (`product-images`) |
| **Auth & Security** | `jose` (access/refresh JWT rotation), Node `crypto.scrypt`, Helmet, CORS allowlist, `@fastify/rate-limit`, `Idempotency-Key`, audit logs |
| **CI/CD & Hosting** | GitHub Actions (Vitest + PostgreSQL CI, signed Android APKs + Web Wasm releases), Docker (`docker-compose.yml`), Render (`render.yaml`) |

---

## 📂 Project Structure

```text
EVA_Canteen/
├── backend/                          # Node.js 22 / TypeScript / Fastify 5 API
│   ├── src/
│   │   ├── config/                   # Zod-validated environment configuration
│   │   ├── infra/
│   │   │   ├── db/                   # PostgreSQL pool, Drizzle schema, migrations & seed
│   │   │   ├── push/                 # FCM HTTP v1 adapter & localized message builder
│   │   │   ├── realtime/             # WebSocket event broker
│   │   │   └── storage/              # Media storage port (Supabase Storage / local disk)
│   │   ├── modules/                  # analytics, auth, catalog, health, media, notifications,
│   │   │                             # orders, realtime, settings, wallet
│   │   └── shared/                   # App errors, Cairo time/order IDs, HTTP idempotency, scrypt
│   ├── test/                         # Vitest unit & PostgreSQL integration test suites
│   ├── Dockerfile                    # Multi-stage production container
│   └── drizzle.config.ts
├── flutter_app/                      # Flutter v2 cross-platform client (Android, iOS, Wasm Web)
│   ├── android/                      # Android 12+ splash, signing config & FCM setup
│   ├── ios/                          # iOS LaunchScreen & app runner
│   ├── web/                          # Wasm-ready web shell & startup splash
│   ├── assets/                       # Layered EVA emblem PNGs, wallpapers, Nunito & Cairo fonts
│   ├── lib/
│   │   ├── app/                      # Root app widget & go_router configuration
│   │   ├── core/                     # Models, i18n, API & WS clients, Riverpod, image cache, FCM
│   │   ├── design_system/            # EvaTokens, EvaThemeBuilder, Moon backdrop & shared widgets
│   │   └── features/                 # Splash, Auth, Student Menu/Cart/Orders, Admin KDS/Catalog/Ops/Analytics, Settings
│   └── test/                         # Automated unit & widget tests
├── docs/
│   ├── media/                        # README screenshots & animated demo GIFs
│   └── openapi.json                  # Exported OpenAPI 3.1 API specification
├── .github/workflows/
│   ├── ci.yml                        # Backend lint/typecheck/migrations/tests + Docker + Flutter CI
│   └── release-android.yml           # Signed Android APKs + Flutter Web Wasm GitHub Releases
├── docker-compose.yml                # Local PostgreSQL 16 + Fastify API stack
├── render.yaml                       # Render.com Web Service blueprint
├── .env.example                      # Environment variable template
└── package.json                      # Root convenience scripts across backend & Flutter
```

---

## 🚀 Quick Start

### 1. Run the Backend & PostgreSQL (Docker Compose)

```bash
git clone https://github.com/e6ad2020/EVA_Canteen.git
cd EVA_Canteen
cp .env.example .env

# Option A: Start PostgreSQL in Docker and run Fastify locally with hot reload
docker compose up -d postgres
cd backend
npm ci
npm run db:migrate
npm run db:seed
npm run dev

# Option B: Run the full PostgreSQL + API stack inside Docker
docker compose up --build -d
```

- **API & WebSocket base URL:** `http://localhost:8080` (`GET /api/v1/health/live`, `GET /api/v1/health/ready`, `WS /ws/v1`)
- **Interactive OpenAPI Docs (when `ENABLE_SWAGGER=true`):** `http://localhost:8080/docs` (exported spec at [`docs/openapi.json`](docs/openapi.json))

### 2. Run or Build the Flutter App

```bash
cd flutter_app
flutter pub get

# Analyze & run full widget/unit test suite
flutter analyze && flutter test

# Run locally on Chrome / Android / Emulator
flutter run

# Build WebAssembly (Wasm) bundle
flutter build web --wasm --no-web-resources-cdn --release

# Build split Android release APKs (arm64-v8a & armeabi-v7a)
flutter build apk --release --split-per-abi --target-platform android-arm,android-arm64
```

To point the mobile APK at a local backend during LAN testing, open **Settings → Canteen Server Endpoint** and enter `http://<LAN-IP>:8080`.

### 3. Run Quality Checks

```bash
# Backend unit tests, typecheck, lint, formatting & production build
cd backend
npx vitest run test/unit/ && npm run typecheck && npm run lint && npm run format:check && npm run build

# Flutter static analysis & tests
cd ../flutter_app
flutter analyze && flutter test
```

### Local Dev Seed Accounts (`NODE_ENV=development`)

Running `npm run db:seed` in development seeds 4 categories, 16 menu items, 5 bundles, EN/AR translations, default settings, and demo accounts:

| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@canteen.app` *(or `BOOTSTRAP_ADMIN_EMAIL`)* | `admin123456` *(or `BOOTSTRAP_ADMIN_PASSWORD`)* |
| **Kitchen Staff** | `kitchen@canteen.app` | `staff123456` |
| **Student** | `student@eva.edu` | `student123456` |
| **Student** | `sara@eva.edu` | `student123456` |

> **Production Seeding Note:** When `NODE_ENV=production`, `npm run db:seed` skips all demo accounts and demo menu items — creating only the configured bootstrap admin (via `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`), default `app_settings`, and bilingual `translations`.

<details>
<summary><strong>Production Deployment Guide (Render + Supabase + GitHub Actions)</strong></summary>

1. **Supabase PostgreSQL & RLS:**
   - Apply Drizzle migrations using a direct/session `:5432` Postgres URL (`npm run db:migrate`), and point `DATABASE_URL` on Render to Supabase's **Supavisor IPv4 Session Pooler** (`DATABASE_SSL=auto` or `require`).
   - Enable default-deny Row-Level Security (`ENABLE ROW LEVEL SECURITY` with no permissive `anon`/`authenticated` policies) on all 15 `public.*` tables since Fastify handles all auth/RBAC server-side.
2. **Supabase Storage (`product-images`):**
   - Create a public bucket named `product-images` (`file_size_limit = 5242880`, `allowed_mime_types = ['image/webp']`) with public `SELECT` access on `storage.objects` and writes restricted to `service_role`.
3. **Render Blueprint ([render.yaml](render.yaml)):**
   - Root directory `backend`, build command `npm ci --include=dev && npm run build`, start command `npm start`, health check `/api/v1/health/live`.
   - Provide `DATABASE_URL`, `DIRECT_URL`, separate 32+ char `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=product-images`, `MEDIA_STORAGE_DRIVER=supabase`, `CANTEEN_TIMEZONE=Africa/Cairo`, `CORS_ORIGINS`, and optional `FIREBASE_SERVICE_ACCOUNT_B64` (raw/base64 service account JSON).
4. **GitHub Actions Release Signing ([release-android.yml](.github/workflows/release-android.yml)):**
   - Configure repository secrets `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, and optional `GOOGLE_SERVICES_JSON_B64` for signed, FCM-enabled release builds.

</details>

---

## 📲 Download Releases

Pre-built signed release packages are generated via GitHub Actions and published on [**GitHub Releases**](https://github.com/e6ad2020/EVA_Canteen/releases/latest):

| Variant | Best For | Direct Download (`v2.0.1`) |
| :--- | :--- | :--- |
| **Android ARM64 (`arm64-v8a`)** *(Recommended)* | Modern 64-bit Android phones (smallest & fastest) | [Download `EVA-Canteen-v2.0.1-arm64-v8a.apk`](https://github.com/e6ad2020/EVA_Canteen/releases/download/v2.0.1/EVA-Canteen-v2.0.1-arm64-v8a.apk) |
| **Android ARM32 (`armeabi-v7a`)** | Older 32-bit Android devices | [Download `EVA-Canteen-v2.0.1-armeabi-v7a.apk`](https://github.com/e6ad2020/EVA_Canteen/releases/download/v2.0.1/EVA-Canteen-v2.0.1-armeabi-v7a.apk) |
| **Android Universal** | Any Android device (`arm64-v8a`, `armeabi-v7a`, `x86_64`) | [Download `EVA-Canteen-v2.0.1-universal.apk`](https://github.com/e6ad2020/EVA_Canteen/releases/download/v2.0.1/EVA-Canteen-v2.0.1-universal.apk) |
| **Web (WebAssembly)** | Self-hosted Wasm web bundle (offline CanvasKit/Skwasm) | [Download `EVA-Canteen-v2.0.1-web-wasm.zip`](https://github.com/e6ad2020/EVA_Canteen/releases/download/v2.0.1/EVA-Canteen-v2.0.1-web-wasm.zip) |

> SHA-256 verification checksums are included in [`SHA256SUMS.txt`](https://github.com/e6ad2020/EVA_Canteen/releases/download/v2.0.1/SHA256SUMS.txt) on every release.

---

## 👥 Team & Credits

Designed & engineered by students at **EVA International Applied Technology School**:

- **Eyad Gaber**
- **Anwar Qasem**
- **Dina Mahmoud**
- **Ahmed Mohamed**

---

## 📄 License

Licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) for details.
