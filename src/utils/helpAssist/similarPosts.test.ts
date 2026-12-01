import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimilarPostIndex, formatSimilar, keywords, type SolvedPost } from './similarPosts';
import { getDef } from '../settings/registry';

const MIN_SCORE = getDef('help.similar.minScore').default as number;

const post = (id: string, title: string, body = ''): SolvedPost => ({
  id,
  title,
  body,
  url: `https://discord.com/channels/1/${id}`,
});

const corpus: SolvedPost[] = [
  post('1', 'DHT22 sensor always returns nan', 'My DHT22 humidity sensor on pin 2 reads nan every time. Using the Adafruit DHT library.'),
  post('2', 'SSD1306 OLED display stays blank', 'The 128x64 OLED with I2C address 0x3C shows nothing. Adafruit SSD1306 library.'),
  post('3', 'Servo jitters when motor runs', 'SG90 servo shakes and jitters when the DC motor starts, powered from the 5V pin.'),
  post('4', 'ESP32 will not connect to WiFi', 'WiFi.status() never becomes WL_CONNECTED on my ESP32 devkit, router is 2.4 GHz.'),
  post('5', 'HC-05 bluetooth module not pairing', 'HC-05 blinks fast and my phone cannot pair with it.'),
  post('6', 'Stepper motor only vibrates', 'NEMA 17 stepper with A4988 driver vibrates but does not turn.'),
  post('7', 'LCD 16x2 shows only blocks', 'I2C LCD 16x2 shows a row of white blocks, no text. Potentiometer adjusted.'),
  post('8', 'Button press counted twice', 'Push button registers two presses, need debounce.'),
  post('9', 'Ultrasonic HC-SR04 gives 0 distance', 'HC-SR04 echo always returns zero distance.'),
  post('10', 'NeoPixel strip wrong colours', 'WS2812B strip shows random colours, FastLED library, 5V supply.'),
  post('11', 'MPU6050 readings drift', 'MPU6050 gyro yaw drifts over time.'),
  post('12', 'RFID RC522 not detecting cards', 'MFRC522 reader does not detect any card, SPI wiring checked.'),
  post('13', 'Upload fails on Nano clone', 'avrdude stk500_getsync not in sync on CH340 Nano.'),
  post('14', 'Relay module clicks but lamp stays off', 'The relay clicks but the lamp does not switch.'),
  post('15', 'SD card initialization failed', 'SD.begin() fails with a microSD module on SPI.'),
  post('16', 'DS18B20 reads -127', 'DS18B20 temperature sensor returns -127 with OneWire.'),
  post('17', 'Keypad 4x4 wrong keys', 'Membrane keypad returns wrong characters.'),
  post('18', 'GPS NEO-6M no fix', 'NEO-6M GPS module never gets a fix indoors.'),
  post('19', 'IR remote codes random', 'IR receiver prints random hex codes.'),
  post('20', 'Joystick values jump', 'Analog joystick values jump around at rest.'),
  post('21', 'ESP8266 keeps resetting', 'NodeMCU resets with wdt reset when WiFi connects.'),
  post('22', 'Load cell HX711 unstable', 'HX711 load cell readings unstable.'),
];

const index = new SimilarPostIndex(corpus);
const ids = (title: string, body = '') => index.find(title, body, { minScore: MIN_SCORE }).map((m) => m.post.id);

test('keywords drop stopwords, generic help words, code, URLs and numbers', () => {
  assert.deepEqual(keywords('Arduino help: my code is not working, problem with the project'), []);
  assert.deepEqual(keywords('DHT22 sensors return NaN https://example.com/x ```int x = 5;``` 1234 0x3C'), ['dht22', 'sensor', 'return', 'nan']);
  assert.deepEqual(keywords('HC-05 module always shows nothing'), ['hc-05']);
  assert.deepEqual(keywords('<@123456> <:smile:987654> batteries'), ['battery']);
});

test('a clearly similar post finds the solved one', () => {
  assert.deepEqual(ids('DHT22 gives nan', 'humidity sensor DHT22 always nan values'), ['1']);
  assert.equal(ids('OLED blank screen SSD1306', 'my ssd1306 oled display is blank')[0], '2');
  assert.equal(ids('HC-05 will not pair', 'phone cannot pair to my hc-05 bluetooth')[0], '5');
});

test('weak or generic overlap shows nothing', () => {
  assert.deepEqual(ids('help please', 'my arduino code is not working, any help?'), []);
  assert.deepEqual(ids('Motor question', 'what motor should I buy for a robot car?'), []);
  // One shared keyword is never enough, however rare.
  assert.deepEqual(ids('DHT22 wiring', 'which resistor do I need?'), []);
  assert.deepEqual(ids('', ''), []);
});

test('results are capped and the new post itself is excluded', () => {
  const twin = new SimilarPostIndex([
    post('a', 'DHT22 returns nan', 'dht22 humidity nan'),
    post('b', 'DHT22 nan humidity', 'dht22 nan reading'),
    post('c', 'DHT22 humidity nan again', 'dht22 nan'),
    post('d', 'DHT22 nan values', 'dht22 humidity'),
  ]);
  assert.equal(twin.find('DHT22 humidity nan', '', { minScore: MIN_SCORE }).length, 3);
  assert.ok(!twin.find('DHT22 humidity nan', '', { minScore: MIN_SCORE, excludeId: 'a' }).some((m) => m.post.id === 'a'));
});

test('formatSimilar renders safe markdown links', () => {
  const out = formatSimilar([{ post: post('9', 'Fix [this](evil) *now*'), score: 1, shared: [] }]);
  assert.equal(out, '- [Fix thisevil now](https://discord.com/channels/1/9)');
});
