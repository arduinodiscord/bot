/**
 * Serial monitor / compiler error decoder: a curated table of common Arduino
 * and ESP errors, each with a plain explanation and the most likely fixes.
 *
 * Pure (no discord.js): the "Explain error" context menu, the help-thread
 * auto reply and the screenshot OCR path all call {@link decodeErrors}.
 *
 * Only add an entry when its meaning and fixes are well established. A wrong
 * explanation posted by a bot does more harm than no explanation.
 */

export interface DecodedError {
  /** Stable id, used to post each error at most once per thread. */
  id: string;
  title: string;
  /** 1-3 short lines: what the error means. */
  meaning: string;
  /** 2-4 likely fixes, most likely first. */
  fixes: string[];
  /** A tag (src/utils/tags.ts) that covers the error in more depth. */
  tag?: string;
  /** False for informational matches that are not worth an automatic reply. */
  auto: boolean;
}

interface ErrorEntry {
  id: string;
  pattern: RegExp;
  /** Shown only when no other (non-fallback) entry matched. */
  fallbackOnly?: boolean;
  /** Default true. */
  auto?: boolean;
  tag?: string;
  /**
   * Builds the decoded error from the match and the whole text. Returning
   * null means "matched, but nothing worth saying" (e.g. a normal boot line).
   */
  decode: (match: RegExpMatchArray, text: string) => Omit<DecodedError, 'id' | 'tag' | 'auto'> | null;
}

/** GCC quotes names with ' or with ‘ ’ depending on locale. */
const Q = `['‘’\`]`;

/** Keep a captured name short and free of markdown that could break the embed. */
const name = (raw: string | undefined): string =>
  (raw ?? '').replace(/[`*~|<>@\\]/g, '').slice(0, 60);

/** Escape underscores for embed titles, where `my_var_name` would turn italic. */
const titleName = (raw: string | undefined): string => name(raw).replace(/_/g, '\\_');

const EXCEPTION_DECODER =
  'Decode the Backtrace line with the ESP Exception Decoder (IDE plugin, or `monitor_filters = esp32_exception_decoder` in PlatformIO) to get the exact file and line';

/** Note added when the faulting address is 0 or just above it (null + field offset). */
function nullPointerNote(text: string): string {
  const m = /\bEXCVADDR\s*[:=]\s*(0x[0-9a-f]{8})\b/i.exec(text);
  if (!m) return '';
  const addr = parseInt(m[1], 16);
  if (addr >= 0x1000) return '';
  return addr === 0
    ? '\nEXCVADDR is 0x00000000, so this is a null pointer: something used a pointer or object that was never set up.'
    : `\nEXCVADDR is ${m[1]}, just above zero, so this is almost certainly a null pointer (a field of an object that was never set up).`;
}

const GURU: Record<string, { meaning: string; fixes: string[] }> = {
  LoadProhibited: {
    meaning: 'The code tried to read from an invalid memory address.',
    fixes: ['Check pointers and objects are initialised before use', 'Check array indexes stay inside the array'],
  },
  StoreProhibited: {
    meaning: 'The code tried to write to an invalid memory address.',
    fixes: ['Check pointers and objects are initialised before use', 'Check array indexes and buffer sizes (writing past the end)'],
  },
  IllegalInstruction: {
    meaning:
      'The CPU tried to run something that is not valid code. A common cause is a function that should return a value but has no return statement.',
    fixes: ['Make sure every non-void function returns a value on every path', 'Check function pointers and callbacks'],
  },
  InstrFetchProhibited: {
    meaning: 'The CPU jumped to an invalid address, usually through a null or corrupted function pointer (a callback that was never set).',
    fixes: ['Check callbacks and function pointers are set before they are called', 'Look for buffer overflows that could corrupt memory'],
  },
  IntegerDivideByZero: {
    meaning: 'An integer was divided by zero.',
    fixes: ['Check the divisor before dividing (also with `%`)'],
  },
  'Unhandled debug exception': {
    meaning: 'A debug watchpoint fired. Usually a task ran out of stack (look for "Stack canary watchpoint triggered").',
    fixes: ['Move large local arrays out of functions (make them global or static)', 'Give the task a larger stack'],
  },
  'Interrupt wdt timeout': {
    meaning: 'An interrupt handler, or code running with interrupts disabled, took too long.',
    fixes: ['Keep interrupt handlers short: set a flag and do the work in loop()', 'No `delay()`, `Serial.print()` or long loops inside an interrupt handler'],
  },
  'Cache disabled but cached memory region accessed': {
    meaning: 'An interrupt handler ran while the flash was busy (for example during a flash write) and used code or data stored in flash.',
    fixes: ['Mark interrupt handlers with `IRAM_ATTR`', 'Keep data an interrupt handler uses in RAM (not `const` tables in flash)'],
  },
};

const ESP8266_EXCEPTIONS: Record<string, { label: string; meaning: string; fixes: string[] }> = {
  '0': {
    label: 'IllegalInstruction',
    meaning: 'The CPU tried to run something that is not valid code. Often an interrupt handler without `IRAM_ATTR`, or a function missing its return statement.',
    fixes: ['Mark interrupt handlers with `IRAM_ATTR`', 'Make sure every non-void function returns a value'],
  },
  '2': {
    label: 'InstructionFetchError',
    meaning: 'The CPU jumped to an invalid address, usually through a bad function pointer or after memory corruption.',
    fixes: ['Check callbacks and function pointers', 'Look for buffer overflows'],
  },
  '3': {
    label: 'LoadStoreError',
    meaning: 'A read or write used memory that does not allow it, often reading a PROGMEM / flash string as if it were in RAM.',
    fixes: ['Read PROGMEM data with `pgm_read_byte()` / `strcpy_P()` and friends', 'Check pointers'],
  },
  '9': {
    label: 'LoadStoreAlignment',
    meaning: 'A value was read or written at an address not aligned to its size, often from casting a byte buffer to a larger type.',
    fixes: ['Copy bytes into a properly typed variable with `memcpy()` instead of casting the pointer', 'Check pointers'],
  },
  '28': {
    label: 'LoadProhibited',
    meaning: 'The code tried to read from an invalid memory address.',
    fixes: ['Check pointers and objects are initialised before use', 'Check array indexes'],
  },
  '29': {
    label: 'StoreProhibited',
    meaning: 'The code tried to write to an invalid memory address.',
    fixes: ['Check pointers and objects are initialised before use', 'Check array indexes and buffer sizes'],
  },
};

/** ESP32 reset reasons, keyed by the name printed in brackets after `rst:0x..`. */
const RESET_REASONS: Record<string, { meaning: string; fixes: string[]; auto: boolean; tag?: string } | null> = {
  POWERON_RESET: null, // a normal power-on boot
  DEEPSLEEP_RESET: null, // a normal wake from deep sleep
  SW_RESET: {
    meaning: 'The chip was reset by software: `ESP.restart()` in your code, or a crash. If it keeps rebooting, look for a Guru Meditation or abort() message just above.',
    fixes: ['Scroll up for the crash message printed before the reset', 'Check your code for `ESP.restart()` calls'],
    auto: false,
  },
  SW_CPU_RESET: {
    meaning: 'The chip was reset by software: `ESP.restart()` in your code, or a crash. If it keeps rebooting, look for a Guru Meditation or abort() message just above.',
    fixes: ['Scroll up for the crash message printed before the reset', 'Check your code for `ESP.restart()` calls'],
    auto: false,
  },
  ...Object.fromEntries(
    ['TG0WDT_SYS_RESET', 'TG1WDT_SYS_RESET', 'TGWDT_CPU_RESET', 'RTCWDT_SYS_RESET', 'RTCWDT_CPU_RESET', 'OWDT_RESET'].map((k) => [
      k,
      {
        meaning: 'A watchdog timer reset the chip because some code blocked for too long without letting the system run (or an interrupt handler hung).',
        fixes: ['Avoid long blocking loops: add `delay(1)` or `yield()` inside loops that wait for something', 'Keep interrupt handlers short'],
        auto: true,
      },
    ])
  ),
  RTCWDT_BROWN_OUT_RESET: {
    meaning: 'The supply voltage dropped too low (a brownout), so the chip reset. This is a power problem, not a code problem.',
    fixes: ['Use a better USB cable and port, or a supply that can deliver enough current', 'Power motors, servos and LED strips separately (with a shared GND)'],
    auto: true,
    tag: 'power',
  },
};

const ENTRIES: ErrorEntry[] = [
  {
    id: 'avrdude-sync',
    pattern: /stk500_recv\(\)|stk500_getsync\(\)|stk500v2_ReceiveMessage\(\)|not in sync: resp=|programmer is not responding/i,
    tag: 'avrdude',
    decode: () => ({
      title: 'Upload failed: the board did not respond (avrdude)',
      meaning: 'The IDE could not talk to the bootloader on the board, so the sketch was not uploaded. Your code is not the problem here.',
      fixes: [
        'Check Tools > Board and Tools > Port match the board that is plugged in',
        'Try another USB cable (some only carry power) and disconnect anything on pins 0 and 1',
        'For a Nano clone, try Tools > Processor > ATmega328P (Old Bootloader)',
        'Close the Serial Monitor or any other program using the port',
      ],
    }),
  },
  {
    id: 'sketch-too-big',
    pattern: /Sketch too big|(?:data|text) section exceeds available space|region [`'‘]?\w+['’]? overflowed|will not fit in region/i,
    decode: (_m, text) => ({
      title: 'Sketch too big',
      meaning: /data section exceeds|region [`'‘]?dram/i.test(text)
        ? 'The global variables need more RAM than the board has.'
        : /Sketch too big|text section exceeds/i.test(text)
          ? 'The compiled sketch does not fit in the board\'s flash memory.'
          : 'The compiled sketch or its variables do not fit in the board\'s memory.',
      fixes: [
        'Wrap fixed text in `F()`, like `Serial.println(F("text"))`, to keep it out of RAM',
        'Remove unused libraries and large arrays, or move constant tables to `PROGMEM`',
        'On ESP32, choose a larger Tools > Partition Scheme',
        'Use a board with more memory (for example a Mega or an ESP32)',
      ],
    }),
  },
  {
    id: 'not-declared',
    pattern: new RegExp(`${Q}([^'‘’\`\\s]{1,60})${Q} was not declared in this scope`),
    decode: (m) => ({
      title: `'${titleName(m[1])}' was not declared in this scope`,
      meaning: `The compiler does not know the name \`${name(m[1])}\` at that point in the code.`,
      fixes: [
        'Check the spelling and capitals (`digitalWrite`, not `digitalwrite`)',
        'Declare variables before use, and outside `setup()` if `loop()` uses them too',
        'If it comes from a library, check the `#include` line and that the right board is selected',
        'Check for a missing `}` further up, which can swallow the code below it',
      ],
    }),
  },
  {
    id: 'does-not-name-type',
    pattern: new RegExp(`${Q}([^'‘’\`\\s]{1,60})${Q} does not name a type`),
    decode: (m) => ({
      title: `'${titleName(m[1])}' does not name a type`,
      meaning: `The compiler does not recognise \`${name(m[1])}\` as a type. Usually the library that defines it is not included or installed, or a statement sits outside any function.`,
      fixes: [
        'Check the `#include` for the library that provides it, and that the library is installed',
        'Check the spelling and capitals',
        'Move statements (like `x = 5;`) into `setup()` or `loop()`; only declarations can go outside functions',
      ],
    }),
  },
  {
    id: 'missing-header',
    pattern: /([\w./+-]{1,80}\.h(?:pp)?):? No such file or directory/i,
    tag: 'libmissing',
    decode: (m) => ({
      title: `${titleName(m[1])}: No such file or directory`,
      meaning: `The sketch includes \`${name(m[1])}\` but the compiler cannot find it. Usually the library that provides it is not installed, or it is for a different board.`,
      fixes: [
        'Install the library: Sketch > Include Library > Manage Libraries, and search for the header name',
        'Check the spelling and capitals in the `#include` line',
        'Some headers only exist for some boards (for example `WiFi.h` on ESP32): check the selected board',
      ],
    }),
  },
  {
    id: 'expected-semicolon',
    pattern: new RegExp(`expected ${Q};${Q} before`),
    decode: () => ({
      title: "expected ';' before ...",
      meaning: 'The compiler expected a `;` before the place it points to. The mistake is usually at the end of the line above the one reported.',
      fixes: ['Look at the end of the previous line for a missing `;`', 'Also check for a missing `)` or `}` just before it'],
    }),
  },
  {
    id: 'port-busy',
    pattern: /(?:ser_open\(\)|could not open port|can'?t open device|COM\d+).{0,120}(?:Access is denied|busy)/i,
    decode: () => ({
      title: 'Serial port is busy',
      meaning: 'The upload tool could not open the serial port because another program is using it.',
      fixes: [
        'Close the Serial Monitor / Plotter, other IDE windows, and any terminal or 3D printer software using the port',
        'Unplug the board, plug it back in, and select the port again',
      ],
    }),
  },
  {
    id: 'linux-port-permission',
    pattern: /\/dev\/tty(?:USB|ACM)\d*.{0,80}Permission denied|Permission denied.{0,80}\/dev\/tty(?:USB|ACM)/i,
    decode: () => ({
      title: 'Permission denied on the serial port (Linux)',
      meaning: 'Your Linux user is not allowed to open the serial port.',
      fixes: [
        'Add yourself to the dialout group: `sudo usermod -aG dialout $USER`',
        'Log out and back in (or reboot) so the change applies',
        'If it still fails, check no other program has the port open',
      ],
    }),
  },
  {
    id: 'esp-connect',
    pattern: /A fatal error occurred: Failed to connect to ESP\w*|Wrong boot mode detected/i,
    tag: 'espcomm',
    decode: () => ({
      title: 'ESP upload failed: could not enter download mode',
      meaning: 'The upload tool (esptool) could not get the chip into its bootloader, so nothing was uploaded.',
      fixes: [
        'Hold the BOOT button, start the upload, and release it when "Connecting..." appears',
        'Use a data USB cable and the right port; install the CP210x or CH340 driver if no port shows up',
        'Disconnect anything wired to the boot pins (GPIO 0, 2, 12 and 15 on ESP32) and try again',
      ],
    }),
  },
  {
    id: 'guru-meditation',
    pattern: /Guru Meditation Error: Core\s+(\d) panic'ed \(([^)]+)\)/i,
    decode: (m, text) => {
      const kind = m[2].trim().replace(/\.$/, '');
      // "Interrupt wdt timeout on CPU1": match on the start of the reason.
      const known = Object.entries(GURU).find(([k]) => kind.toLowerCase().startsWith(k.toLowerCase()));
      if (!known) return null;
      return {
        title: `ESP32 crash: ${known[0]}`,
        meaning: `${known[1].meaning}${nullPointerNote(text)}`,
        fixes: [EXCEPTION_DECODER, ...known[1].fixes],
      };
    },
  },
  {
    id: 'stack-canary',
    pattern: /Stack canary watchpoint triggered \(([^)]+)\)/i,
    decode: (m) => {
      const task = name(m[1].trim());
      return {
        title: `Stack overflow in task ${task.replace(/_/g, '\\_')}`,
        meaning: `The task \`${task}\` used more stack memory than it was given, usually because of large local arrays or deep recursion.`,
        fixes: [
          'Make large local arrays global or `static`',
          /looptask/i.test(task)
            ? 'For loopTask, `SET_LOOP_TASK_STACK_SIZE(16 * 1024);` at the top of the sketch raises its stack'
            : 'For your own tasks, pass a larger stack size to `xTaskCreate()`',
          'Avoid deep recursion',
        ],
      };
    },
  },
  {
    id: 'task-wdt',
    pattern: /task_wdt: Task watchdog got triggered/i,
    decode: () => ({
      title: 'ESP32 task watchdog triggered',
      meaning: 'A task did not get CPU time for several seconds because some code blocked without letting the system run.',
      fixes: [
        'Avoid long busy loops: add `delay(1)` or `yield()` inside loops that wait for something',
        'If you created your own tasks, make sure each one calls `vTaskDelay()` in its loop',
        'Don\'t block inside callbacks or interrupt handlers',
      ],
    }),
  },
  {
    id: 'brownout',
    pattern: /Brownout detector was triggered/i,
    tag: 'power',
    decode: () => ({
      title: 'ESP32 brownout: the supply voltage dropped',
      meaning: 'The supply voltage dipped too low, so the chip reset itself. This is a power problem, not a code problem. WiFi start-up current peaks often cause it.',
      fixes: [
        'Use a better USB cable and port, or a 5V supply that can give at least 500 mA',
        'Power motors, servos and LED strips from a separate supply (with a shared GND)',
        'Add a capacitor (100 to 470 uF) between 3.3V/5V and GND close to the board',
      ],
    }),
  },
  {
    id: 'esp8266-exception',
    pattern: /\bException \((\d{1,2})\):/,
    decode: (m, text) => {
      const known = ESP8266_EXCEPTIONS[m[1]];
      if (!known) return null;
      return {
        title: `ESP8266 crash: Exception (${m[1]}) ${known.label}`,
        meaning: `${known.meaning}${nullPointerNote(text)}`,
        fixes: [
          'Decode the stack dump with the ESP Exception Decoder to get the exact file and line',
          ...known.fixes,
        ],
      };
    },
  },
  {
    id: 'esp8266-wdt',
    pattern: /Soft WDT reset|\bwdt reset\b/i,
    decode: (m) => ({
      title: /soft/i.test(m[0]) ? 'ESP8266 Soft WDT reset' : 'ESP8266 watchdog reset',
      meaning: 'Code ran for too long without letting the system run (WiFi and the watchdog need regular time), so the chip reset.',
      fixes: [
        'Add `yield()` or `delay(0)` inside long loops, especially ones that wait for something',
        'Don\'t use `delay()` or `Serial` inside interrupt handlers, and keep them short',
      ],
    }),
  },
  {
    id: 'esp-reset-reason',
    pattern: /\brst:(0x[0-9a-f]{1,2})\s*\(([A-Z0-9_]+)\)/i,
    decode: (m) => {
      const reason = RESET_REASONS[m[2].toUpperCase()];
      if (!reason) return null;
      return {
        title: `ESP32 reset reason: ${m[2].toUpperCase()} (rst:${m[1]})`,
        meaning: reason.meaning,
        fixes: reason.fixes,
      };
    },
  },
  {
    id: 'board-not-found',
    pattern: /Board at \S+ is not available|Couldn'?t find a Board on the selected port|No device found on \S+|no upload port provided/i,
    decode: () => ({
      title: 'No board found on the selected port',
      meaning: 'The IDE cannot find a board on the port chosen in Tools > Port.',
      fixes: [
        'Plug the board in and select the port again in Tools > Port (the number can change)',
        'Try another USB cable (many are charge-only) and USB port',
        'Install the CH340 or CP210x driver for clone boards',
        'On boards with native USB (Leonardo, Micro, Nano 33, UNO R4), double-press reset to start the bootloader, then upload',
      ],
    }),
  },
  {
    id: 'multiple-libraries',
    pattern: /Multiple libraries were found for "?([^"\n]{1,80})"?/i,
    fallbackOnly: true,
    // Never unprompted: next to an error we don't recognise, "usually
    // harmless" would read as if the post had no real problem.
    auto: false,
    decode: () => ({
      title: 'Multiple libraries were found (usually harmless)',
      meaning: 'Two installed libraries provide the same header and the IDE picked one. This is a note, not the error.',
      fixes: [
        'Look further in the output for the line that says `error:`',
        'If the wrong one was used, remove the duplicate library listed under "Not used"',
      ],
    }),
  },
  {
    id: 'exit-status-1',
    pattern: /exit status 1|Error compiling for board/i,
    fallbackOnly: true,
    // Never unprompted: the asker usually pasted the real error too.
    auto: false,
    decode: () => ({
      title: 'exit status 1',
      meaning: 'This line only says the build failed. The real error is further up in the output.',
      fixes: [
        'Scroll up in the output to the first line that contains `error:`',
        'Use the "Copy error messages" button and paste the whole text in a code block',
      ],
    }),
  },
];

/** Every entry id, for tests and docs. */
export const DECODER_IDS: readonly string[] = ENTRIES.map((e) => e.id);

/** Upper bound on the text scanned, so a huge paste can't make the regexes slow. */
const MAX_SCAN = 20_000;

/**
 * Every recognised error in `text`, in table order (most specific first),
 * at most one per entry. Fallback entries ("exit status 1", "Multiple
 * libraries") are only returned when nothing more specific matched.
 */
export function decodeErrors(text: string): DecodedError[] {
  const scan = text.slice(0, MAX_SCAN);
  const found: DecodedError[] = [];
  const fallback: DecodedError[] = [];
  for (const entry of ENTRIES) {
    const m = scan.match(entry.pattern);
    if (!m) continue;
    const decoded = entry.decode(m, scan);
    if (!decoded) continue;
    let auto = entry.auto ?? true;
    let tag = entry.tag;
    if (entry.id === 'esp-reset-reason') {
      const reason = RESET_REASONS[m[2].toUpperCase()];
      auto = reason?.auto ?? false;
      tag = reason?.tag;
    }
    (entry.fallbackOnly ? fallback : found).push({ id: entry.id, ...decoded, tag, auto });
  }
  // A reset reason only matters on its own; next to a crash, brownout or
  // watchdog message it repeats what that entry already says.
  const primary = found.filter((d) => d.id !== 'esp-reset-reason');
  if (primary.length > 0) return primary;
  if (found.length > 0) return found;
  // "The real error is further up" is wrong when the paste already contains
  // it (an error we just don't have an entry for).
  return hasOtherErrorLine(scan) ? [] : fallback;
}

/** A compiler `error:` line other than the closing "exit status" summary. */
function hasOtherErrorLine(text: string): boolean {
  return text
    .split('\n')
    .some((line) => /\berror:/i.test(line) && !/exit status|Compilation error:\s*$|Error compiling for board/i.test(line));
}

/** The decoded errors worth an unprompted reply. */
export function autoDecodable(text: string): DecodedError[] {
  return decodeErrors(text).filter((d) => d.auto);
}

/** Plain-text bullets for the "Try" field. */
export const formatFixes = (fixes: readonly string[]): string => fixes.map((f) => `- ${f}`).join('\n');
