export type RoomName = 'public:catalog' | 'admin:kds' | `user:${string}`;

export interface RealtimeEnvelope<TEvent extends string = string, TData = unknown> {
  event: TEvent;
  v: 1;
  ts: string;
  data: TData;
}

export type RoomMessageHandler = (room: RoomName, envelope: RealtimeEnvelope) => void;

export interface RealtimeBroker {
  readonly driver: 'in-memory' | 'redis';
  publish(room: RoomName, envelope: RealtimeEnvelope): void;
  subscribe(handler: RoomMessageHandler): () => void;
  close(): Promise<void>;
}
