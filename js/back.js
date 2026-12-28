// Android back button support for the installed app.
// On Android the system back button (or back swipe) goes back one step in the page's history,
// and when there is no history left the app closes. Boltyard is one page, so without this a
// single back press would quit the game from anywhere. We keep one extra "guard" history entry:
// a back press uses it up, we handle the press in the game (close a sheet, pause a fight, return
// to the garage), then put the guard back. Only at the main screen do we let the press through,
// after a "press back again" warning.
// It only runs in the installed app (or when a test sets window.BOLTYARD_BACK), because in a
// normal browser tab the back button should keep its usual meaning.

const GUARD = { boltyard: 'guard' };
const EXIT_WINDOW_MS = 2000;

export function backEnabled() {
  if (window.BOLTYARD_BACK) return true;
  const standalone = ['standalone', 'fullscreen', 'minimal-ui'].some((m) => window.matchMedia(`(display-mode: ${m})`).matches);
  return standalone || document.referrer.startsWith('android-app://');
}

// onBack() returns true when it handled the press, false when the player is at the main screen.
// onExitArmed() is called on that first press at the main screen (to show "press back again").
export function installBack(onBack, onExitArmed) {
  if (!backEnabled()) return;
  let armed = false, guarded = false;
  const guard = () => { if (!guarded) { history.pushState(GUARD, ''); guarded = true; } };
  // Chrome ignores history entries a page adds before the player has touched it, so wait for a tap.
  window.addEventListener('pointerdown', guard, { once: true, capture: true });
  window.addEventListener('popstate', () => {
    if (!guarded) return; // not ours (for example a #duel= link change)
    guarded = false;
    if (onBack()) { armed = false; guard(); return; }
    if (armed) { history.back(); return; } // second press: leave the app
    armed = true;
    onExitArmed();
    setTimeout(() => { armed = false; guard(); }, EXIT_WINDOW_MS);
  });
}
