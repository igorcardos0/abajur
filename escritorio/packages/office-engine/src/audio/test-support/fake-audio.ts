// Fake AudioContext for the audio tests (node has no Web Audio). It records the nodes created, their parameters,
// the connections and every automation call (setValueAtTime / *RampToValueAtTime / cancelScheduledValues),
// start() and stop(). It is a recorder, not a synthesizer. Not part of the package API.

export interface ParamEvent {
  readonly type: 'set' | 'linear' | 'exponential' | 'cancel';
  readonly value: number;
  readonly time: number;
}

export class FakeParam {
  readonly events: ParamEvent[] = [];
  /** Every direct assignment `param.value = x`, in order. */
  readonly assignments: number[] = [];
  private current: number;

  constructor(initial: number) {
    this.current = initial;
  }

  /** Like the real getter in the middle of a ramp: the last value set; ramp targets are not reached by the fake. */
  get value(): number {
    return this.current;
  }

  set value(v: number) {
    this.current = v;
    this.assignments.push(v);
  }

  setValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'set', value, time });
    this.current = value;
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'linear', value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    this.events.push({ type: 'exponential', value, time });
    return this;
  }

  cancelScheduledValues(time: number): this {
    this.events.push({ type: 'cancel', value: 0, time });
    return this;
  }

  /** The automation events without cancel markers, as `[type, value, time]` tuples. */
  timeline(): [string, number, number][] {
    return this.events.filter((e) => e.type !== 'cancel').map((e) => [e.type, e.value, e.time]);
  }
}

export class FakeNode {
  readonly outputs: FakeNode[] = [];
  readonly id: number;
  readonly ctx: FakeAudioContext;
  readonly kind: string;

  constructor(ctx: FakeAudioContext, kind: string) {
    this.ctx = ctx;
    this.kind = kind;
    this.id = ctx.nodes.length;
    ctx.nodes.push(this);
  }

  connect(destination: FakeNode): FakeNode {
    this.outputs.push(destination);
    return destination;
  }

  disconnect(): void {
    this.outputs.length = 0;
  }
}

export class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1);
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'gain');
  }
}

export class FakeBiquad extends FakeNode {
  type = 'lowpass';
  readonly frequency = new FakeParam(350);
  readonly Q = new FakeParam(1);
  readonly gain = new FakeParam(0);
  readonly detune = new FakeParam(0);
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'biquad');
  }
}

export class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam(-24);
  readonly knee = new FakeParam(30);
  readonly ratio = new FakeParam(12);
  readonly attack = new FakeParam(0.003);
  readonly release = new FakeParam(0.25);
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'compressor');
  }
}

export interface StartCall {
  readonly when: number;
  readonly offset: number | undefined;
}

abstract class FakeSource extends FakeNode {
  readonly starts: StartCall[] = [];
  readonly stops: number[] = [];

  start(when = 0, offset?: number): void {
    this.starts.push({ when, offset });
  }

  stop(when = 0): void {
    this.stops.push(when);
  }

  /** The last stop() wins, as in the Web Audio spec. */
  get stopTime(): number | undefined {
    return this.stops[this.stops.length - 1];
  }
}

export class FakeOscillator extends FakeSource {
  type = 'sine';
  readonly frequency = new FakeParam(440);
  readonly detune = new FakeParam(0);
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'oscillator');
  }
}

export class FakeBuffer {
  readonly duration: number;
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  private readonly data: Float32Array;

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

export class FakeBufferSource extends FakeSource {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'buffer-source');
  }
}

export class FakeAudioContext {
  readonly nodes: FakeNode[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly sampleRate = 48000;
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  resumeCalls = 0;
  closeCalls = 0;
  readonly destination: FakeNode;

  constructor() {
    this.destination = new FakeNode(this, 'destination');
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }

  createGain(): FakeGain {
    return new FakeGain(this);
  }

  createBiquadFilter(): FakeBiquad {
    return new FakeBiquad(this);
  }

  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor(this);
  }

  createOscillator(): FakeOscillator {
    return new FakeOscillator(this);
  }

  createBufferSource(): FakeBufferSource {
    return new FakeBufferSource(this);
  }

  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  /** Nodes created so far, in creation order, by kind. */
  all<T extends FakeNode>(kind: string): T[] {
    return this.nodes.filter((n): n is T => n.kind === kind);
  }

  /** Oscillators and buffer sources in creation order. */
  sources(): (FakeOscillator | FakeBufferSource)[] {
    return this.nodes.filter(
      (n): n is FakeOscillator | FakeBufferSource =>
        n instanceof FakeOscillator || n instanceof FakeBufferSource,
    );
  }

  /** The kinds met walking from `node` to the destination along the first output of each node. */
  pathKinds(node: FakeNode): string[] {
    const kinds: string[] = [];
    let current: FakeNode | undefined = node;
    while (current) {
      kinds.push(current.kind);
      current = current.outputs[0];
    }
    return kinds;
  }

  /** The nodes met walking from `node` to the destination along the first output of each node. */
  path(node: FakeNode): FakeNode[] {
    const nodes: FakeNode[] = [];
    let current: FakeNode | undefined = node;
    while (current) {
      nodes.push(current);
      current = current.outputs[0];
    }
    return nodes;
  }

  asContext(): AudioContext {
    return this as unknown as AudioContext;
  }
}
