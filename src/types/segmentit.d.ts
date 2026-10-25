declare module "segmentit" {
  export interface SegmentToken {
    w: string;
    p?: number;
  }

  export interface SegmentOptions {
    simple?: boolean;
    stripPunctuation?: boolean;
  }

  export class Segment {
    constructor();
    doSegment(text: string, options?: SegmentOptions): SegmentToken[];
    use(module: unknown): Segment;
    loadDict(dict: string | string[]): Segment;
  }

  export function useDefault(segment: Segment): Segment;
  export function enPOSTag(tag: number | undefined): string;
  export function cnPOSTag(tag: number | undefined): string;
}
