// The last script: every section has registered itself, the window opens. Without a working folder it shows the first
// start; otherwise the section of the address (the videos by default). The shell runs the first self-test by itself:
// until its report is there the version line under the sections stays empty.
'use strict';

(async () => {
  const s = await loadStatus();
  if (!s.workspace) return;
  await loadScreens();
  route();
  let last = await api('selftest');
  for (let i = 0; !last && i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    last = await api('selftest');
  }
  if (last) {
    $('ver').textContent = `${last.build.version} · ${last.build.commit || '?'} · Electron ${last.build.electron}`;
    if (current === 'selftest' && !selftestRuns) renderReport(last, false);
  }
})().catch((e) => {
  const v = $('st-verdict');
  for (const x of document.querySelectorAll('.view')) x.hidden = x.id !== 'selftest';
  v.hidden = false; v.className = 'verdict bad'; v.textContent = `Окно не открылось как надо: ${e.message}`;
});
