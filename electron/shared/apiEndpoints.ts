export const capabilities = [
  "text.generate", "vision.understand", "image.generate", "image.edit",
  "audio.transcribe", "audio.synthesize", "audio.understand",
] as const;

export type Capability = typeof capabilities[number];

export interface EndpointProfile {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  capability: Capability;
  enabled: boolean;
}

export interface EndpointState {
  revision: number;
  profiles: EndpointProfile[];
  defaults: Partial<Record<Capability, string>>;
}
