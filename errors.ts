export const ERRORS: Record<string, string> = {
  ERR_ANDROID_VERSION: 'Se necesita Android 10 o superior.',
  ERR_NO_CAMERA: 'No se encontró la cámara. Revisa el cable y que esté encendida.',
  ERR_PERMISSION: 'Debes permitir el acceso a la cámara USB.',
  ERR_OPEN: 'No se pudo abrir la cámara. Cierra otras apps que la usen, reconecta el cable e inténtalo de nuevo.',
  ERR_DISCONNECTED: 'La cámara se desconectó.',
  ERR_READ: 'No se pudieron leer las fotos de la cámara.',
  ERR_SAVE: 'No se pudo guardar la foto en el teléfono.',
  ERR_DOWNLOAD: 'La descarga no se completó. Inténtalo de nuevo.',
  ERR_GRAPHIC: 'No se pudo abrir el archivo. Usa un SVG, PNG o JPG.',
  ERR_TEMPLATES: 'No se pudieron guardar las plantillas.',
  ERR_COLLAGE: 'No se pudo abrir una foto del collage. Puede que se haya borrado de la galería.',
};

export function errorMessage(error: unknown) {
  const { code, message } = error as { code?: string; message?: string };
  return ERRORS[code ?? ''] ?? message ?? 'Error desconocido.';
}
