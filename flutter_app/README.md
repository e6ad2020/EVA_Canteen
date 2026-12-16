# EVA Canteen — Flutter Application (`v2.0.1`)

Modern bilingual (**Arabic RTL / English LTR**) Flutter client for **EVA Canteen** at **EVA International Applied Technology School**, paired with the Fastify 5, PostgreSQL (Drizzle ORM), Supabase Storage, WebSocket (`/ws/v1`), and Firebase Cloud Messaging backend in `../backend`.

## Highlights
- **8 Curated Themes (`EvaTokens`):** Headlined by **Moon** (procedural lunar sky & twinkling stars), **Light Blue**, and **Light Red** (illustrated wallpapers), plus **Cobalt**, **Emerald**, **Violet**, **Amber**, and **Monochrome** across Daylight & Night Shift modes with bundled `Cairo` and `Nunito` fonts.
- **Student Experience:** Categorized menu with live/unlimited stock, server-verified pricing quotes & automatic `% OFF` bundle discounts, morphing cart steppers, 1-tap checkout (`Cash`, `Card`, `EVA Wallet`), Live Pickup Pass with bold `#NNN` pickup code + `ORD-YYMMDD-NNN` reference, self-service pending cancellation with automatic wallet refund, background FCM HTTP v1 order-ready alerts, and 1-tap Reorder.
- **Admin & Kitchen Display System (KDS):** Adaptive mobile `NavigationBar` / desktop `NavigationRail` shell, live Kanban board (`Received` | `Preparing`) & searchable Archive (`Delivered` | `Cancelled`) with ticking wait timers, touch-native Catalog & Bundle Studio with server-side WebP photo upload, interactive `fl_chart` Analytics, and Operations & Student Wallet management.

## Connecting to a Local Backend from an Android Phone (`arm64-v8a`)
1. Start PostgreSQL and the Fastify API from the repository root:
   ```bash
   cp .env.example .env
   docker compose up -d postgres
   cd backend && npm ci && npm run db:migrate && npm run db:seed && npm run dev
   ```
2. Install `EVA-Canteen-v2.0.1-arm64-v8a.apk` on your Android device.
3. In the app, tap **Browse menu only** (or sign in) → **Settings** → **Canteen Server Endpoint** and enter `http://<LAN-IP>:8080`.

## Building From Source
```bash
flutter pub get
flutter analyze && flutter test

# Android release split APKs (arm64-v8a & armeabi-v7a)
flutter build apk --release --split-per-abi --target-platform android-arm,android-arm64

# Flutter WebAssembly (Wasm) bundle
flutter build web --wasm --no-web-resources-cdn --release
```
