package expo.modules.nikonusb

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.mtp.MtpDevice
import android.mtp.MtpObjectInfo
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.AtomicFile
import android.util.Base64
import android.util.Size
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import com.caverock.androidsvg.SVG
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.asCoroutineDispatcher
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private const val ACTION_USB_PERMISSION = "expo.modules.nikonusb.USB_PERMISSION"
private const val UNKNOWN_SIZE = 0xFFFFFFFFL
// Matches the longest side of an exported collage.
private const val GRAPHIC_SIDE = 3600
private const val GRAPHIC_PREVIEW_SIDE = 800
private val MIME_TYPES = mapOf(
  "jpg" to "image/jpeg",
  "jpeg" to "image/jpeg",
  "nef" to "image/x-nikon-nef"
)

private fun mimeTypeOf(name: String) = MIME_TYPES[name.substringAfterLast('.').lowercase()]

private fun failure(code: String, message: String, cause: Throwable? = null) =
  CodedException(code, message, cause)

class Layer : Record {
  @Field val uri: String = ""

  /** [x, y, width, height] as fractions of the collage. */
  @Field val rect: List<Double> = emptyList()

  /** Fraction of the collage width. */
  @Field val radius: Double = 0.0
}

class CollageSpec : Record {
  @Field val width: Int = 0
  @Field val height: Int = 0
  @Field val background: String = "#FFFFFF"

  /** Drawn in order. */
  @Field val layers: List<Layer> = emptyList()
}

class NikonUsbModule : Module() {
  // One thread: PTP handles a single transaction at a time, and closing mid-transfer would crash natively.
  private val cameraThread = Executors.newSingleThreadExecutor()
  private val cameraScope = CoroutineScope(cameraThread.asCoroutineDispatcher())

  @Volatile
  private var camera: MtpDevice? = null

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val usbManager: UsbManager
    get() = context.getSystemService(Context.USB_SERVICE) as UsbManager

  private val detachReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val detached = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
      val current = camera ?: return
      if (detached?.deviceName != current.deviceName) return
      camera = null
      cameraThread.execute { current.close() }
      sendEvent("onDisconnect")
    }
  }

  override fun definition() = ModuleDefinition {
    Name("NikonUsb")

    Events("onDisconnect")

    OnCreate {
      ContextCompat.registerReceiver(
        context,
        detachReceiver,
        IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED),
        ContextCompat.RECEIVER_NOT_EXPORTED
      )
    }

    OnDestroy {
      appContext.reactContext?.unregisterReceiver(detachReceiver)
      cameraThread.execute { closeCamera() }
      cameraThread.shutdown()
    }

    AsyncFunction("connect") {
      connect()
    }.runOnQueue(cameraScope)

    AsyncFunction("disconnect") {
      closeCamera()
    }.runOnQueue(cameraScope)

    AsyncFunction("listPhotos") {
      listPhotos()
    }.runOnQueue(cameraScope)

    AsyncFunction("listIds") {
      objectHandles(requireCamera())
    }.runOnQueue(cameraScope)

    AsyncFunction("getPhoto") { id: Int ->
      val info = requireCamera().getObjectInfo(id) ?: throw failure("ERR_READ", "Could not read the photo")
      if (mimeTypeOf(info.name) != null) photoOf(info) else null
    }.runOnQueue(cameraScope)

    AsyncFunction("getThumbnail") { id: Int ->
      requireCamera().getThumbnail(id)?.let {
        "data:image/jpeg;base64," + Base64.encodeToString(it, Base64.NO_WRAP)
      }
    }.runOnQueue(cameraScope)

    AsyncFunction("downloadPhoto") { id: Int ->
      downloadPhoto(id)
    }.runOnQueue(cameraScope)

    AsyncFunction("downloadToCache") { id: Int ->
      downloadToCache(id)
    }.runOnQueue(cameraScope)

    AsyncFunction("saveOriginal") { uri: String ->
      saveOriginal(uri)
    }.runOnQueue(cameraScope)

    AsyncFunction("clearCollagePhotos") {
      collageDirectory.deleteRecursively()
    }.runOnQueue(cameraScope)

    AsyncFunction("exportCollage") { spec: CollageSpec ->
      exportCollage(spec)
    }.runOnQueue(cameraScope)

    AsyncFunction("importGraphic") { uri: String ->
      importGraphic(Uri.parse(uri))
    }

    AsyncFunction("loadTemplates") {
      try {
        templatesFile.readFully().decodeToString()
      } catch (_: FileNotFoundException) {
        null
      }
    }

    AsyncFunction("saveTemplates") { json: String, usedGraphics: List<String> ->
      saveTemplates(json, usedGraphics)
    }
  }

  private fun requireCamera() = camera ?: throw failure("ERR_DISCONNECTED", "The camera is not connected")

  private fun closeCamera() {
    camera?.close()
    camera = null
  }

  private fun connect(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      throw failure("ERR_ANDROID_VERSION", "Android 10 or newer is required")
    }
    closeCamera()

    val device = usbManager.deviceList.values.firstOrNull { device ->
      (0 until device.interfaceCount).any {
        device.getInterface(it).interfaceClass == UsbConstants.USB_CLASS_STILL_IMAGE
      }
    } ?: throw failure("ERR_NO_CAMERA", "No PTP camera found on USB")

    if (!usbManager.hasPermission(device)) requestPermission(device)
    if (!usbManager.hasPermission(device)) {
      throw failure("ERR_PERMISSION", "USB permission was denied")
    }

    val connection = usbManager.openDevice(device)
      ?: throw failure("ERR_OPEN", "Could not open the USB device")
    val opened = MtpDevice(device)
    // On failure open() closes the connection itself.
    if (!opened.open(connection)) throw failure("ERR_OPEN", "Could not open a PTP session")
    camera = opened
    return device.productName ?: "PTP"
  }

  private fun requestPermission(device: UsbDevice) {
    val answered = CountDownLatch(1)
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) = answered.countDown()
    }
    val context = context
    ContextCompat.registerReceiver(
      context,
      receiver,
      IntentFilter(ACTION_USB_PERMISSION),
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
    try {
      val intent = Intent(ACTION_USB_PERMISSION).setPackage(context.packageName)
      usbManager.requestPermission(
        device,
        PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
      )
      answered.await(60, TimeUnit.SECONDS)
    } finally {
      context.unregisterReceiver(receiver)
    }
  }

  private fun objectHandles(device: MtpDevice): List<Int> {
    val storages = device.storageIds ?: throw failure("ERR_READ", "Could not read the camera storages")
    return storages
      // A zero low half means the slot has no card.
      .filter { it and 0xFFFF != 0 }
      .flatMap { storage ->
        val handles = device.getObjectHandles(storage, 0, 0)
          ?: throw failure("ERR_READ", "Could not list the photos")
        handles.toList()
      }
  }

  private fun photoOf(info: MtpObjectInfo): Map<String, Any> = mapOf(
    "id" to info.objectHandle,
    "name" to info.name,
    "size" to info.compressedSizeLong.toDouble(),
    "date" to info.dateCreated.toDouble()
  )

  // shortcut: reads every photo's info up front, page it if cards with thousands of photos list too slowly
  private fun listPhotos(): List<Map<String, Any>> {
    val device = requireCamera()
    val photos = objectHandles(device)
      .mapNotNull { device.getObjectInfo(it) }
      .filter { mimeTypeOf(it.name) != null }
      .sortedByDescending { it.dateCreated }
      .map { photoOf(it) }
    // Unplugging makes every read return null, which would look like a shorter list.
    requireCamera()
    return photos
  }

  private fun downloadPhoto(id: Int): String {
    val device = requireCamera()
    val info = device.getObjectInfo(id) ?: throw failure("ERR_READ", "Could not read the photo")
    return saveImage(info.name) { copyFromCamera(device, info, it) }
  }

  private fun copyFromCamera(device: MtpDevice, info: MtpObjectInfo, target: ParcelFileDescriptor) {
    val expected = info.compressedSizeLong
    val complete = device.importFile(info.objectHandle, target) &&
      (expected == UNKNOWN_SIZE || target.statSize == expected)
    if (!complete) throw failure("ERR_DOWNLOAD", "The photo was not fully copied")
  }

  private val collageDirectory: File
    get() = File(context.cacheDir, "collage")

  private fun downloadToCache(id: Int): String {
    val device = requireCamera()
    val info = device.getObjectInfo(id) ?: throw failure("ERR_READ", "Could not read the photo")
    // A new folder each time keeps the name for the gallery and never reuses a URI the image cache knows.
    val directory = File(collageDirectory, System.nanoTime().toString())
    if (!directory.mkdirs()) throw failure("ERR_SAVE", "Could not create the folder")
    val file = File(directory, File(info.name).name)
    try {
      val mode = ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_WRITE_ONLY
      ParcelFileDescriptor.open(file, mode).use { copyFromCamera(device, info, it) }
    } catch (e: Exception) {
      directory.deleteRecursively()
      throw e
    }
    return Uri.fromFile(file).toString()
  }

  private fun saveOriginal(uri: String): String {
    val file = File(requireNotNull(Uri.parse(uri).path))
    return saveImage(file.name) { target ->
      file.inputStream().use { it.copyTo(FileOutputStream(target.fileDescriptor)) }
    }
  }

  private fun exportCollage(spec: CollageSpec): String {
    val collage = Bitmap.createBitmap(spec.width, spec.height, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(collage)
      canvas.drawColor(Color.parseColor(spec.background))
      spec.layers.forEach { drawLayer(canvas, it, spec) }
      return saveImage("Collage_${System.currentTimeMillis()}.jpg") {
        // Not closed here: the descriptor belongs to saveImage.
        val out = FileOutputStream(it.fileDescriptor)
        if (!collage.compress(Bitmap.CompressFormat.JPEG, 95, out)) {
          throw failure("ERR_SAVE", "Could not write the collage")
        }
      }
    } finally {
      collage.recycle()
    }
  }

  private fun drawLayer(canvas: Canvas, layer: Layer, spec: CollageSpec) {
    val (x, y, width, height) = layer.rect
    // Rounding the edges, not the sizes, leaves no gaps between neighbours.
    val target = Rect(
      (x * spec.width).roundToInt(),
      (y * spec.height).roundToInt(),
      ((x + width) * spec.width).roundToInt(),
      ((y + height) * spec.height).roundToInt()
    )
    val image = decodePhoto(layer.uri, max(target.width(), target.height()))
    // A shader, because clipping to a rounded path leaves jagged corners.
    val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    paint.shader = BitmapShader(image, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
      val matrix = Matrix()
      matrix.setRectToRect(RectF(centerCrop(image, target)), RectF(target), Matrix.ScaleToFit.FILL)
      setLocalMatrix(matrix)
    }
    val radius = (layer.radius * spec.width).toFloat()
    canvas.drawRoundRect(RectF(target), radius, radius, paint)
    image.recycle()
  }

  private val graphicsDirectory: File
    get() = File(context.filesDir, "graphics")

  private val templatesFile: AtomicFile
    get() = AtomicFile(File(context.filesDir, "templates.json"))

  private fun saveTemplates(json: String, usedGraphics: List<String>) {
    val file = templatesFile
    val out = file.startWrite()
    try {
      out.write(json.toByteArray())
      file.finishWrite(out)
    } catch (e: Exception) {
      file.failWrite(out)
      throw failure("ERR_TEMPLATES", "Could not save the templates", e)
    }
    // Only after the write succeeded, so a saved template never loses its files.
    val used = usedGraphics.map { Uri.parse(it).path }.toSet()
    graphicsDirectory.listFiles()?.filter { it.path !in used }?.forEach { it.delete() }
  }

  /** Turns an SVG or an image into PNGs, so the screen and the export draw exactly the same. */
  private fun importGraphic(uri: Uri): Map<String, Any> {
    val image = try {
      if (isXml(uri)) renderSvg(uri) else decodeGraphic(uri)
    } catch (e: Exception) {
      throw failure("ERR_GRAPHIC", "Could not read the graphic", e)
    }
    val scale = min(1.0, GRAPHIC_PREVIEW_SIDE.toDouble() / max(image.width, image.height))
    val preview = Bitmap.createScaledBitmap(
      image,
      max(1, (image.width * scale).roundToInt()),
      max(1, (image.height * scale).roundToInt()),
      true
    )
    val name = System.nanoTime().toString()
    return mapOf(
      "uri" to writeGraphic(image, "$name.png"),
      "preview" to writeGraphic(preview, "$name-preview.png"),
      "aspect" to image.width.toDouble() / image.height
    )
  }

  private fun openGraphic(uri: Uri) =
    context.contentResolver.openInputStream(uri) ?: throw failure("ERR_GRAPHIC", "Could not open the graphic")

  private fun isXml(uri: Uri): Boolean = openGraphic(uri).use { input ->
    val head = ByteArray(64)
    val length = max(0, input.read(head))
    String(head, 0, length).trimStart('\uFEFF', ' ', '\t', '\r', '\n').startsWith("<")
  }

  private fun renderSvg(uri: Uri): Bitmap {
    val svg = openGraphic(uri).use { SVG.getFromInputStream(it) }
    if (svg.documentViewBox == null) svg.setDocumentViewBox(0f, 0f, svg.documentWidth, svg.documentHeight)
    val box = svg.documentViewBox
    require(box.width() > 0 && box.height() > 0) { "The SVG has no size" }
    val size = scaledSize(box.width().toDouble(), box.height().toDouble())
    svg.setDocumentWidth(size.width.toFloat())
    svg.setDocumentHeight(size.height.toFloat())
    val image = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
    svg.renderToCanvas(Canvas(image))
    return image
  }

  private fun decodeGraphic(uri: Uri): Bitmap =
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
      if (max(info.size.width, info.size.height) > GRAPHIC_SIDE) {
        val size = scaledSize(info.size.width.toDouble(), info.size.height.toDouble())
        decoder.setTargetSize(size.width, size.height)
      }
    }

  private fun scaledSize(width: Double, height: Double): Size {
    val scale = GRAPHIC_SIDE / max(width, height)
    return Size(max(1, (width * scale).roundToInt()), max(1, (height * scale).roundToInt()))
  }

  private fun writeGraphic(image: Bitmap, name: String): String {
    graphicsDirectory.mkdirs()
    val file = File(graphicsDirectory, name)
    val written = FileOutputStream(file).use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    if (!written) {
      file.delete()
      throw failure("ERR_SAVE", "Could not save the graphic")
    }
    return Uri.fromFile(file).toString()
  }
  // ImageDecoder applies the EXIF orientation.
  private fun decodePhoto(uri: String, minSide: Int): Bitmap =
    try {
      val source = ImageDecoder.createSource(context.contentResolver, Uri.parse(uri))
      ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        decoder.setTargetSampleSize(max(1, min(info.size.width, info.size.height) / minSide))
      }
    } catch (e: Exception) {
      throw failure("ERR_COLLAGE", "Could not read a photo of the collage", e)
    }

  private fun centerCrop(photo: Bitmap, target: Rect): Rect {
    val scale = min(photo.width.toDouble() / target.width(), photo.height.toDouble() / target.height())
    val width = (target.width() * scale).toInt()
    val height = (target.height() * scale).toInt()
    val left = (photo.width - width) / 2
    val top = (photo.height - height) / 2
    return Rect(left, top, left + width, top + height)
  }

  /** Saves to Pictures/Nikon and returns the content URI; leaves nothing behind when [write] fails. */
  private fun saveImage(name: String, write: (ParcelFileDescriptor) -> Unit): String {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Images.Media.DISPLAY_NAME, name)
      put(MediaStore.Images.Media.MIME_TYPE, mimeTypeOf(name))
      put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Nikon")
      put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
    val uri = resolver.insert(collection, values)
      ?: throw failure("ERR_SAVE", "Could not create the file")
    try {
      val file = resolver.openFileDescriptor(uri, "w")
        ?: throw failure("ERR_SAVE", "Could not open the file")
      file.use(write)
      val published = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
      if (resolver.update(uri, published, null, null) != 1) {
        throw failure("ERR_SAVE", "Could not publish the photo")
      }
    } catch (e: Exception) {
      resolver.delete(uri, null, null)
      throw e
    }
    return uri.toString()
  }
}
