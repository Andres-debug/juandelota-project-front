import { NativeModule, requireOptionalNativeModule } from 'expo';

export type Photo = {
  id: number;
  name: string;
  size: number;
  /** Milliseconds since epoch; 0 when the camera does not report it. */
  date: number;
};

export type CollageSpec = {
  width: number;
  height: number;
  background: string;
  /** Drawn in order. Each rect is [x, y, width, height]; every value is a fraction of the collage. */
  layers: { uri: string; rect: number[]; radius: number }[];
};

declare class NikonUsbModule extends NativeModule<{ onDisconnect: () => void }> {
  /** Resolves with the camera's name. */
  connect(): Promise<string>;
  disconnect(): Promise<void>;
  /** Newest first. */
  listPhotos(): Promise<Photo[]>;
  /** JPEG data URI, or null when the camera has none for this photo. */
  getThumbnail(id: number): Promise<string | null>;
  /** Every object on the camera, folders included. Much faster than listPhotos. */
  listIds(): Promise<number[]>;
  /** null when the object is not a photo. */
  getPhoto(id: number): Promise<Photo | null>;
  /** Saves the original to Pictures/Nikon and resolves with its content URI. */
  downloadPhoto(id: number): Promise<string>;
  /** Copies the original to the app's cache and resolves with its file URI. */
  downloadToCache(id: number): Promise<string>;
  /** Saves a photo from downloadToCache to Pictures/Nikon. */
  saveOriginal(uri: string): Promise<string>;
  /** Deletes everything downloadToCache has stored. */
  clearCollagePhotos(): Promise<boolean>;
  /** Saves one JPEG to Pictures/Nikon. */
  exportCollage(spec: CollageSpec): Promise<string>;
  /** Converts an SVG or image into the PNGs a template uses. */
  importGraphic(uri: string): Promise<{ uri: string; preview: string; aspect: number }>;
  /** null when nothing has been saved yet. */
  loadTemplates(): Promise<string | null>;
  /** Replaces the saved templates and deletes every graphic not listed in usedGraphics. */
  saveTemplates(json: string, usedGraphics: string[]): Promise<void>;
}

// null on iOS, on web and in Expo Go, where the native module does not exist.
export default requireOptionalNativeModule<NikonUsbModule>('NikonUsb');
