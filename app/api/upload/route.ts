import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { getSellerSessionFromRequest } from '@/lib/seller-session-server';
import { checkDistributedRateLimit, clientIp } from '@/lib/rate-limit-ip';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_VIDEO_SIZE = 250 * 1024 * 1024; // 250MB
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

function hasExpectedFileSignature(buffer: Buffer, resourceType: 'image' | 'video', mimeType: string) {
  if (resourceType === 'image') {
    if (mimeType === 'image/jpeg') return buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mimeType === 'image/webp') {
      return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    }
    return false;
  }

  if (mimeType === 'video/webm') {
    return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  }
  return buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
}

function uploadFolder(resourceType: 'image' | 'video', requestedFolder: FormDataEntryValue | null) {
  const fallback = resourceType === 'video' ? 'beauty-therapy/seller-videos' : 'beauty-therapy/uploads';
  const requested = String(requestedFolder ?? '').trim();
  const allowed = new Set([
    'beauty-therapy/uploads',
    'beauty-therapy/seller-products',
    'beauty-therapy/seller-blog',
    'beauty-therapy/seller-videos',
  ]);

  return requested && allowed.has(requested) ? requested : fallback;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ipLimit = await checkDistributedRateLimit(`upload-ip:${clientIp(request)}`, 10, 60_000)
    if (!ipLimit.ok) {
      return NextResponse.json(
        { error: 'Demasiadas subidas. Inténtalo más tarde.' },
        { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) } },
      )
    }

    const contentLength = Number(request.headers.get('content-length') ?? 0)
    if (contentLength > MAX_VIDEO_SIZE + 131_072) {
      return NextResponse.json({ error: 'La solicitud supera el tamaño máximo permitido.' }, { status: 413 })
    }

    const session = await getSellerSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: 'Sesión de vendedor no válida.' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file');
    const webpOnly = formData.get('webpOnly') === 'true';
    const resourceType = formData.get('resourceType') === 'video' ? 'video' : 'image';
    const folder = uploadFolder(resourceType, formData.get('folder'));

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (!process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      return NextResponse.json(
        { error: 'Falta configurar Cloudinary en las variables de entorno.' },
        { status: 500 }
      );
    }

    const allowedTypes =
      resourceType === 'video'
        ? ALLOWED_VIDEO_TYPES
        : webpOnly
          ? ['image/webp']
          : ALLOWED_IMAGE_TYPES;
    const maxFileSize = resourceType === 'video' ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;

    // Validate file size
    if (file.size > maxFileSize) {
      return NextResponse.json(
        {
          error:
            resourceType === 'video'
              ? `El video supera el limite de 250MB. Tamano: ${(file.size / 1024 / 1024).toFixed(2)}MB`
              : `File size exceeds 5MB limit. Size: ${(file.size / 1024 / 1024).toFixed(2)}MB`,
        },
        { status: 400 }
      );
    }

    // Validate file type
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        {
          error: webpOnly
            ? 'Solo se permiten archivos WebP'
            : `Invalid file type. Allowed types: ${allowedTypes.join(', ')}`,
        },
        { status: 400 }
      );
    }

    // Convert file to buffer
    const buffer = await file.arrayBuffer();
    const fileBuffer = Buffer.from(buffer)
    if (!hasExpectedFileSignature(fileBuffer, resourceType, file.type)) {
      return NextResponse.json({ error: 'El contenido del archivo no coincide con su formato declarado.' }, { status: 400 })
    }

    const sellerLimit = await checkDistributedRateLimit(
      `seller-upload:${session.brandId}:${resourceType}`,
      resourceType === 'video' ? 6 : 40,
      60 * 60_000,
    )
    if (!sellerLimit.ok) {
      return NextResponse.json(
        { error: 'Se alcanzó el límite de subidas por hora.' },
        { status: 429, headers: { 'Retry-After': String(sellerLimit.retryAfterSeconds) } },
      )
    }

    const uint8Array = new Uint8Array(buffer);

    const uploadOptions =
      resourceType === 'video'
        ? {
            folder,
            resource_type: 'video' as const,
            format: 'mp4',
            transformation: [
              { quality: 'auto:good' },
              { fetch_format: 'auto' },
              { video_codec: 'h264', audio_codec: 'aac', bit_rate: '1200k' },
            ],
            eager: [{ width: 400, height: 711, crop: 'fill', format: 'webp', start_offset: '0' }],
            eager_async: true,
          }
        : {
            folder,
            resource_type: 'image' as const,
            format: 'webp',
            quality: 'auto',
            fetch_format: 'auto',
            flags: ['progressive', 'immutable_cache'],
            transformation: [{ quality: 'auto', fetch_format: 'webp', flags: 'progressive' }],
            colors: true,
            default_source: true,
            responsive_width: true,
            eager_async: true,
          }

    return new Promise((resolve) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        uploadOptions,
        (error, result) => {
          if (error) {
            console.error('Cloudinary upload error:', error);
            resolve(
              NextResponse.json(
                {
                  error:
                    resourceType === 'video'
                      ? 'Error al subir el video a Cloudinary'
                      : 'Error al subir la imagen a Cloudinary',
                },
                { status: 500 }
              )
            );
          } else if (result) {
            resolve(
              NextResponse.json({
                url: result.secure_url,
                publicId: result.public_id,
                width: result.width,
                height: result.height,
                size: result.bytes,
                format: result.format,
                colors: resourceType === 'image' ? result.colors || [] : [],
                resourceType,
                thumbnailUrl:
                  resourceType === 'video'
                    ? result.eager?.[0]?.secure_url ||
                      result.secure_url.replace(
                        '/video/upload/',
                        '/video/upload/so_0,f_webp,w_400,h_711,c_fill/'
                      )
                    : undefined,
                duration: resourceType === 'video' ? result.duration : undefined,
              })
            );
          }
          else {
            resolve(
              NextResponse.json(
                { error: 'Cloudinary no devolvio un resultado valido.' },
                { status: 500 }
              )
            );
          }
        }
      );

      uploadStream.end(uint8Array);
    });
  } catch (error) {
    console.error('Upload error:', error);
    return NextResponse.json(
      { error: 'No se pudo procesar la subida.' },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json(
    { error: 'Method not allowed. Use POST to upload files.' },
    { status: 405 }
  );
}
