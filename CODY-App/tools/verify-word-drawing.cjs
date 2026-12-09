'use strict';

// Uses an unsaved, owned Word document and an isolated C.O.D.Y. engine profile.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: wait } = require('node:timers/promises');
const { app, screen } = require('electron');
const { NativeEngine } = require('../frontend/original-cody/src/native-engine');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-word-drawing-'));
app.setPath('userData', profile);
const title = 'CODY Word Drawing Fixture ' + process.pid;
const engine = new NativeEngine({ runtimeDirectory: process.env.CODY_TEST_RUNTIME });
const state = () => engine.request('drawing-controls-state');
const report = path.resolve(__dirname, '../reports/word-drawing-validation.json');

const script = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "$word = $null; $document = $null; $owned = $false",
  "function Position {",
  "  $left=0; $top=0; $width=0; $height=0",
  "  $window.GetPoint([ref]$left,[ref]$top,[ref]$width,[ref]$height,$target)",
  "  [Console]::WriteLine((@{x=$left;y=$top;width=$width;height=$height;zoom=$window.View.Zoom.Percentage} | ConvertTo-Json -Compress))",
  "}",
  "try {",
  "  if(Get-Process WINWORD -ErrorAction SilentlyContinue) { throw 'Close existing Word instances before running the owned fixture.' }",
  "  $word = New-Object -ComObject Word.Application",
  "  if($word.Documents.Count -ne 0) { throw 'Word session is in use.' }",
  "  $owned = $true; $word.Visible = $true; $word.DisplayAlerts = 0",
  "  $document = $word.Documents.Add(); $window = $document.ActiveWindow",
  "  $window.Caption = $env:CODY_WORD_DRAWING_TITLE",
  "  $document.Content.Text = ((1..70 | ForEach-Object { 'Fixture paragraph ' + $_ + ' with ordinary text for the drawing test.' }) -join [char]13)",
  "  $target = $document.Paragraphs.Item(10).Range.Duplicate",
  "  $target.End = $target.End - 1",
  "  $window.View.Zoom.Percentage = 100",
  "  $window.Activate(); $null = (New-Object -ComObject WScript.Shell).AppActivate($window.Caption)",
  "  Start-Sleep -Milliseconds 550; Position",
  "  while($null -ne ($command = [Console]::ReadLine())) {",
  "    switch($command) {",
  "      scroll { $window.SmallScroll(5,0,0,0); Start-Sleep -Milliseconds 180; Position }",
  "      hide { $window.ScrollIntoView($document.Paragraphs.Item(55).Range,$true); [Console]::WriteLine('{\"hidden\":true}') }",
  "      return { $window.ScrollIntoView($target,$true); Start-Sleep -Milliseconds 180; Position }",
  "      zoom { $window.View.Zoom.Percentage = 115; $window.ScrollIntoView($target,$true); Start-Sleep -Milliseconds 220; Position }",
  "      default { throw 'Unknown fixture command.' }",
  "    }",
  "  }",
  "} catch { [Console]::WriteLine((@{error=$_.Exception.Message} | ConvertTo-Json -Compress)); exit 1 }",
  "finally {",
  "  $discard=0; if($document) { $document.Close([ref]$discard) }",
  "  if($owned) { $word.Quit([ref]$discard) }",
  "}",
].join('\r\n');

async function until(label, matches) {
  let value;
  for (let i = 0; i < 100; i++) {
    value = await state();
    if (matches(value)) { console.log('PASS: ' + label); return value.follow.marks[0]; }
    await wait(100);
  }
  throw Error(label + ': ' + JSON.stringify(value?.follow));
}

app.whenReady().then(async () => {
  let helper, lines, exit;
  try {
    await engine.refresh();
    helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: { ...process.env, CODY_WORD_DRAWING_TITLE: title },
      windowsHide: true,
    });
    exit = new Promise(resolve => helper.once('close', resolve));
    helper.on('error', error => console.error(error.message));
    helper.stderr.pipe(process.stderr);
    lines = createInterface({ input: helper.stdout });
    const rows = lines[Symbol.asyncIterator]();
    async function result(command) {
      if (command) helper.stdin.write(command + '\n');
      const row = await Promise.race([rows.next(), wait(command ? 15000 : 35000, { done: true }, { ref: false })]);
      assert.equal(row.done, false, 'Word did not respond to ' + (command || 'startup'));
      const value = JSON.parse(row.value);
      if (value.error) throw Error(value.error);
      return value;
    }
    const first = await result();
    assert.ok(first.width > 0 && first.height > 0, 'initial Word range must be visible');
    const display = screen.getPrimaryDisplay(), scale = display.scaleFactor;
    const monitor = screen.dipToScreenPoint(display.bounds);
    const width = display.bounds.width * scale, height = display.bounds.height * scale;
    await engine.request('drawing-controls-test-highlight', {
      windowTitlePrefix: title,
      x: (first.x - monitor.x) / width,
      y: (first.y - monitor.y) / height,
      width: first.width / width,
      height: first.height / height,
    });
    const mark = value => value.follow?.marks[0];
    const original = await until('real Word range binds to visible ink', value =>
      value.follow?.ownerForeground && mark(value)?.visible && mark(value)?.anchored);
    const scrolled = await result('scroll');
    const distance = scrolled.y - first.y;
    assert.ok(Math.abs(distance) > 20, 'the real Word range moved on screen');
    await engine.request('drawing-controls-test-screen-change', { reason: 'scroll' });
    await until('same ring follows the Word range after scroll', value =>
      mark(value)?.visible && mark(value)?.id === original.id && Math.abs(mark(value).y - distance) < 16);
    await result('hide');
    await engine.request('drawing-controls-test-screen-change', { reason: 'scroll' });
    await until('offscreen Word range hides its own ring', value => mark(value) && !mark(value).visible);
    await result('return');
    await engine.request('drawing-controls-test-screen-change', { reason: 'scroll' });
    await until('returning to the Word range restores the same ring', value =>
      mark(value)?.visible && mark(value)?.id === original.id);
    const zoomed = await result('zoom');
    await engine.request('drawing-controls-test-screen-change', { reason: 'scroll' });
    await until('Word zoom keeps the retained ring tied to the range', value =>
      mark(value)?.visible && mark(value)?.id === original.id &&
      Math.abs(mark(value).targetBounds?.Y - zoomed.y) < 20);
    await engine.request('clear');
    assert.equal((await state()).showing, false);
    fs.writeFileSync(report, JSON.stringify({ passed: true, scale, scrollDistancePx: distance, zoom: zoomed.zoom }, null, 2));
  } catch (error) {
    console.error(error);
    fs.writeFileSync(report, JSON.stringify({ passed: false, error: error.message }, null, 2));
    process.exitCode = 1;
  } finally {
    if (engine.connected) await engine.request('clear').catch(() => {});
    if (helper) {
      helper.stdin.end();
      const code = await Promise.race([exit, wait(6000, 'timed-out', { ref: false })]);
      if (code === 'timed-out') helper.kill();
      if (code !== 0 && !process.exitCode) {
        fs.writeFileSync(report, JSON.stringify({ passed: false, error: 'The owned Word fixture did not exit cleanly.' }, null, 2));
        process.exitCode = 1;
      }
    }
    lines?.close();
    await engine.close();
    app.exit(process.exitCode || 0);
  }
});