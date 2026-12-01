import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECODER_IDS, autoDecodable, decodeErrors, formatFixes } from './errorDecoder';
import tags from '../tags';

const ids = (text: string) => decodeErrors(text).map((d) => d.id);

/** Real-world output for each entry. Every entry must have at least one sample. */
const samples: Record<string, string[]> = {
  'avrdude-sync': [
    'avrdude: stk500_recv(): programmer is not responding\navrdude: stk500_getsync() attempt 1 of 10: not in sync: resp=0x00',
    'avrdude: stk500v2_ReceiveMessage(): timeout',
  ],
  'sketch-too-big': [
    'Sketch too big; see https://support.arduino.cc/hc/en-us/articles/360013825179 for tips on reducing it.\ntext section exceeds available space in board',
    'Not enough memory; see https://support.arduino.cc/... data section exceeds available space in board',
    "region `dram0_0_seg' overflowed by 1234 bytes",
  ],
  'not-declared': [
    "sketch_jan1a.ino:12:3: error: 'ledPin' was not declared in this scope",
    'error: ‘myServo’ was not declared in this scope',
  ],
  'does-not-name-type': ["error: 'Adafruit_SSD1306' does not name a type"],
  'missing-header': [
    'sketch.ino:1:10: fatal error: Adafruit_GFX.h: No such file or directory\n #include <Adafruit_GFX.h>\ncompilation terminated.',
  ],
  'expected-semicolon': ["error: expected ';' before '}' token"],
  'port-busy': [
    'avrdude: ser_open(): can\'t open device "\\\\.\\COM3": Access is denied.',
    'A fatal error occurred: Could not open COM5, the port is busy or doesn\'t exist.',
    'could not open port /dev/ttyUSB0: [Errno 16] Device or resource busy',
  ],
  'linux-port-permission': [
    "avrdude: ser_open(): can't open device \"/dev/ttyACM0\": Permission denied",
    "could not open port /dev/ttyUSB0: [Errno 13] Permission denied: '/dev/ttyUSB0'",
  ],
  'esp-connect': [
    'A fatal error occurred: Failed to connect to ESP32: Wrong boot mode detected (0x13)! The chip needs to be in download mode.',
    'A fatal error occurred: Failed to connect to ESP8266: Timed out waiting for packet header',
  ],
  'guru-meditation': [
    "Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled.\nEXCVADDR: 0x00000000",
    "Guru Meditation Error: Core  1 panic'ed (Interrupt wdt timeout on CPU1).",
  ],
  'stack-canary': ['Debug exception reason: Stack canary watchpoint triggered (loopTask)'],
  'task-wdt': ['E (10225) task_wdt: Task watchdog got triggered. The following tasks did not reset the watchdog in time:'],
  brownout: ['Brownout detector was triggered\n\nets Jun  8 2016 00:22:57'],
  'esp8266-exception': ['--------------- CUT HERE FOR EXCEPTION DECODER ---------------\n\nException (28):\nepc1=0x40201234 epc2=0x00000000 epc3=0x00000000 excvaddr=0x00000010 depc=0x00000000'],
  'esp8266-wdt': ['Soft WDT reset\n\n>>>stack>>>', ' ets Jan  8 2013,rst cause:4, boot mode:(3,6)\n\nwdt reset'],
  'esp-reset-reason': ['rst:0x8 (TG1WDT_SYS_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)'],
  'board-not-found': [
    'Board at COM4 is not available',
    "Couldn't find a Board on the selected port. Check that you have the correct port selected.",
    'No device found on COM7',
  ],
  'multiple-libraries': ['Multiple libraries were found for "Servo.h"\n Used: C:\\...\\Servo\n Not used: C:\\...\\Servo'],
  'exit-status-1': ['exit status 1\nCompilation error: exit status 1'],
};

test('every table entry has a sample, and each sample decodes to it first', () => {
  for (const id of DECODER_IDS) assert.ok(samples[id]?.length, `no sample for ${id}`);
  for (const [id, texts] of Object.entries(samples))
    for (const text of texts) assert.equal(ids(text)[0], id, `${id}: ${text}`);
});

test('decoded entries are short, plain and well formed', () => {
  for (const texts of Object.values(samples))
    for (const text of texts)
      for (const d of decodeErrors(text)) {
        assert.ok(d.title.length <= 256, d.title);
        assert.ok(d.meaning.split('\n').length <= 3, d.meaning);
        assert.ok(d.fixes.length >= 1 && d.fixes.length <= 4, d.id);
        for (const s of [d.title, d.meaning, ...d.fixes]) {
          assert.ok(!s.includes('!'), `exclamation mark in ${d.id}: ${s}`);
          assert.ok(!s.includes('—'), `em dash in ${d.id}: ${s}`);
        }
        if (d.tag) assert.ok(tags[d.tag], `${d.id} links unknown tag ${d.tag}`);
      }
});

test('tags link to the existing guides', () => {
  const tagOf = (text: string) => decodeErrors(text)[0]?.tag;
  assert.equal(tagOf(samples['avrdude-sync'][0]), 'avrdude');
  assert.equal(tagOf(samples['esp-connect'][0]), 'espcomm');
  assert.equal(tagOf(samples['missing-header'][0]), 'libmissing');
  assert.equal(tagOf(samples.brownout[0]), 'power');
});

test('captured names appear in the title', () => {
  assert.equal(decodeErrors(samples['not-declared'][0])[0].title, "'ledPin' was not declared in this scope");
  assert.equal(decodeErrors(samples['not-declared'][1])[0].title, "'myServo' was not declared in this scope");
  assert.equal(decodeErrors(samples['missing-header'][0])[0].title, 'Adafruit\\_GFX.h: No such file or directory');
  assert.match(decodeErrors(samples['missing-header'][0])[0].meaning, /`Adafruit_GFX\.h`/);
});

test('Guru Meditation decodes the exception and spots null pointers', () => {
  const load = decodeErrors(samples['guru-meditation'][0])[0];
  assert.equal(load.title, 'ESP32 crash: LoadProhibited');
  assert.match(load.meaning, /null pointer/);
  assert.match(load.fixes[0], /Exception Decoder/);
  const offset = decodeErrors("Guru Meditation Error: Core  0 panic'ed (StoreProhibited)\nEXCVADDR: 0x0000000c")[0];
  assert.match(offset.meaning, /null pointer/);
  const far = decodeErrors("Guru Meditation Error: Core  0 panic'ed (StoreProhibited)\nEXCVADDR: 0x3ffb1234")[0];
  assert.doesNotMatch(far.meaning, /null pointer/);
  assert.equal(decodeErrors(samples['guru-meditation'][1])[0].title, 'ESP32 crash: Interrupt wdt timeout');
  for (const kind of ['IllegalInstruction', 'InstrFetchProhibited', 'IntegerDivideByZero', 'Cache disabled but cached memory region accessed'])
    assert.equal(decodeErrors(`Guru Meditation Error: Core  1 panic'ed (${kind}). Exception was unhandled.`)[0]?.title, `ESP32 crash: ${kind}`);
  // An exception we have no explanation for says nothing rather than guessing.
  assert.deepEqual(ids("Guru Meditation Error: Core  1 panic'ed (SomethingNew)"), []);
});

test('stack canary crash reports the stack overflow and the loopTask fix', () => {
  const found = decodeErrors(
    "Guru Meditation Error: Core  1 panic'ed (Unhandled debug exception).\nDebug exception reason: Stack canary watchpoint triggered (loopTask)"
  );
  assert.deepEqual(found.map((d) => d.id), ['guru-meditation', 'stack-canary']);
  assert.ok(found[1].fixes.some((f) => f.includes('SET_LOOP_TASK_STACK_SIZE')));
});

test('ESP8266 exceptions decode the known codes only', () => {
  for (const code of ['0', '2', '3', '9', '28', '29'])
    assert.deepEqual(ids(`Exception (${code}):\nepc1=0x40201234`), ['esp8266-exception']);
  assert.deepEqual(ids('Exception (6):\nepc1=0x40201234'), []);
  assert.match(decodeErrors(samples['esp8266-exception'][0])[0].meaning, /null pointer/);
});

test('reset reasons: normal boots say nothing, informative ones are not auto-posted', () => {
  assert.deepEqual(ids('rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)'), []);
  assert.deepEqual(ids('rst:0x5 (DEEPSLEEP_RESET),boot:0x13'), []);
  const sw = decodeErrors('rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)');
  assert.equal(sw[0].id, 'esp-reset-reason');
  assert.equal(sw[0].auto, false);
  assert.equal(decodeErrors('rst:0xf (RTCWDT_BROWN_OUT_RESET),boot:0x13')[0].tag, 'power');
  assert.equal(decodeErrors(samples['esp-reset-reason'][0])[0].auto, true);
  // Next to the crash itself, the reset line adds nothing.
  assert.deepEqual(ids("Guru Meditation Error: Core  1 panic'ed (LoadProhibited)\nrst:0xc (SW_CPU_RESET),boot:0x13"), [
    'guru-meditation',
  ]);
});

test('fallback entries only show when nothing specific matched', () => {
  assert.deepEqual(ids("error: 'x' was not declared in this scope\nexit status 1"), ['not-declared']);
  assert.deepEqual(ids('Multiple libraries were found for "Servo.h"\nexit status 1'), ['multiple-libraries', 'exit-status-1']);
  assert.deepEqual(
    ids('Multiple libraries were found for "WiFi.h"\nfatal error: Foo.h: No such file or directory'),
    ['missing-header']
  );
});

test('ordinary help-post text decodes to nothing', () => {
  for (const text of [
    'my two servos are not in sync',
    'the LED does not turn on, what am I doing wrong?',
    'No such file or directory: /dev/ttyUSB0',
    'access is denied when I open the folder',
    'I get an exception when I run my python script',
    'the error is gone now, thanks',
    'how do I reset the board?',
    'is the brownout a problem on a Nano?',
  ])
    assert.deepEqual(ids(text), [], text);
});

test('auto replies skip informational entries', () => {
  assert.deepEqual(autoDecodable('rst:0xc (SW_CPU_RESET),boot:0x13'), []);
  assert.equal(autoDecodable(samples.brownout[0])[0].id, 'brownout');
});

test('captured names cannot inject markdown or mentions', () => {
  const d = decodeErrors("error: '@everyone*`x' was not declared in this scope")[0];
  assert.ok(d && !d.title.includes('@') && !d.title.includes('`'));
});

test('formatFixes renders a plain bullet list', () => {
  assert.equal(formatFixes(['a', 'b']), '- a\n- b');
});

test('exit status 1 is never posted unprompted, and not at all next to a real error', () => {
  const paste = [
    "sketch.ino: In function 'void loop()':",
    "sketch.ino:12:5: error: 'class Servo' has no member named 'writ'",
    'exit status 1',
    "Compilation error: 'class Servo' has no member named 'writ'",
  ].join('\n');
  assert.deepEqual(autoDecodable(paste), []);
  assert.ok(!decodeErrors(paste).some((d) => d.id === 'exit-status-1'));
  // On its own (someone pasted only the last line), Explain error still explains it, but not unprompted.
  assert.ok(decodeErrors('exit status 1').some((d) => d.id === 'exit-status-1'));
  assert.deepEqual(autoDecodable('exit status 1'), []);
});
