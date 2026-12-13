# Mobile update — temporary Washing Demo tab

This package is based on the uploaded mobile.zip. It preserves the existing app and adds a temporary `Washing Demo` tab that opens the separate Expo Router page `/washing-machine`.

## Install from monorepo root
```bash
pnpm install
```
The mobile package now declares `expo-notifications` compatible with Expo SDK 54. Rebuild the Android development client because BLE and notifications are native modules:
```bash
cd apps/mobile
npx expo prebuild
npx expo run:android
```

The page remains local-only: ESP32 BLE -> app state -> local notification. No backend/API calls are made by the demo route.

The tab is intentionally temporary. Remove the `Washing Demo` entry from the tab array in `app/index.tsx` when you no longer want it visible; you can also delete `app/washing-machine.tsx` and remove `expo-notifications` if unused elsewhere.

BLE contract must match the demo firmware:
- Device: CG-WASH-01
- Service: cafe0001-7a3b-4c2d-9e1f-1234567890ab
- Characteristic: cafe0002-7a3b-4c2d-9e1f-1234567890ab
