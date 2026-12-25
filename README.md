# The Sheepshead Fold

A cross-platform **Sheepshead** card game built with **React Native + Expo (SDK 58) & TypeScript**, optimized for **Web** and compiled to **native iOS & Android**.

> **AI-Generated Project Disclosure:** This repository—including the game engine, AI logic, cross-platform UI, backend server, test suites, security/CI pipelines, and documentation—was entirely generated using AI coding assistants under human direction and review.

## Features

- **Authentic Wisconsin Sheepshead Engine (`src/engine/`)**:
  - **5-Player Wisconsin Sheepshead** (6 cards + 2-card blind) and **3-Player Sheepshead** (10 cards + 2-card blind).
  - Exact 32-card deck (120 points total), 14-card trump order (`Q♣ > Q♠ > Q♥ > Q♦ > J♣ > J♠ > J♥ > J♦ > A♦ > 10♦ > K♦ > 9♦ > 8♦ > 7♦`), and strict follow-suit / called-Ace / hold-card enforcement.
  - Configurable house rules: **Called Ace** (with Call-a-10 fallback & Go Alone) or **Jack of Diamonds**, **Leasters** or **Doublers** on all-pass, optional **Cracking & Recracking**, plus **Schneider (2x)** and **No-Tricker / Schwarz (3x)** scoring.
- **4-Color Open-Source Vector SVG Decks (`src/components/cards/`)**:
  - Standard 4-color suits for instant readability: **Spades (Black)**, **Clubs (Green)**, **Hearts (Red)**, **Diamonds (Blue)**.
  - 4 selectable vector SVG deck styles rendered natively via `react-native-svg`: **Classic Vector**, **Bavarian Heritage**, **Modern Minimal**, and **Jumbo High-Contrast**.
- **Variable Difficulty & Configurable CPU Personalities (`src/engine/ai.ts`)**:
  - Per-player difficulty (**Easy / Med / Hard**) across 5 Wisconsin & German heritage tiers (**Backyard**, **Garage**, **Basement**, **Corner Bar**, **Supper Club**) and behavior presets (**Maverick**, **Bold**, **Tavern Balanced**, **Cautious**, **Safe Rock**) plus fine-tuned sliders for **Risk Appetite**, **Go-Alone Tendency**, **Schmear Aggression**, and **Trump Lead Aggression**.
- **Interactive Training Academy (`src/app/training.tsx`)**:
  - 5 hands-on lessons with live card challenges covering the 32-card point system, 14-trump hierarchy, following suit (avoiding the Queen/Jack trap), burying & calling, and schmearing/scoring.
- **Live In-Game Tips & Strategic Advisor (`src/engine/advisor.ts`)**:
  - Toggleable Coach banner with one-tap recommendations and visual card highlighting across picking, burying, calling, cracking, and trick play.

## Running Locally

```bash
# Install dependencies (first time only)
npm install

# Start the Web dev server (opens at http://localhost:8081)
npm run web

# Export production Web bundle (outputs to dist/)
npm run build:web

# Run unit tests, TypeScript check, and Expo linter
npm test
npm run typecheck
npm run lint
```

## Native Mobile Builds (iOS & Android)

This project uses Expo Continuous Native Generation (`app.json` + `eas.json`) and compiles to native iOS/Android components:

```bash
# Local native builds (requires Xcode / Android Studio)
npx expo run:ios
npx expo run:android

# Cloud native builds with EAS (no local Xcode/Android Studio required)
npx eas-cli@latest build --platform android --profile preview
npx eas-cli@latest build --platform ios --profile preview
```

## License

This project is dedicated to the public domain under [The Unlicense](UNLICENSE).
