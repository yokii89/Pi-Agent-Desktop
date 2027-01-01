//! D3D11 capture/readback adapted from Freefall win/capture.rs (see NOTICE.md).
use crate::{
    frame::Bgra,
    protocol::{Request, check},
    windows::hwnd,
};
use std::sync::atomic::AtomicU64;
use std::time::{Duration, Instant};
use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::HMODULE;
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::core::Interface;

fn err(_: windows::core::Error) -> String {
    "capture_unavailable".into()
}

struct D3d {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    winrt: IDirect3DDevice,
}

impl D3d {
    fn new() -> Result<Self, String> {
        let mut device = None;
        let mut context = None;
        // SAFETY: valid out pointers, with the device/context owned by this thread.
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(err)?;
        }
        let device: ID3D11Device = device.ok_or("capture_device")?;
        let context: ID3D11DeviceContext = context.ok_or("capture_context")?;
        let guard: ID3D11Multithread = context.cast().map_err(err)?;
        // SAFETY: the free-threaded capture pool shares this device.
        unsafe {
            let _ = guard.SetMultithreadProtected(true);
        }
        let dxgi: IDXGIDevice = device.cast().map_err(err)?;
        // SAFETY: the DXGI device is a valid D3D11 device.
        let winrt = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .and_then(|i| i.cast())
            .map_err(err)?;
        Ok(Self {
            device,
            context,
            winrt,
        })
    }

    fn read(&self, texture: &ID3D11Texture2D, size: SizeInt32) -> Result<Bgra, String> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: Map is paired with Unmap; no pixels escape the mapped lifetime.
        unsafe {
            texture.GetDesc(&mut desc);
            if size.Width <= 0
                || size.Height <= 0
                || size.Width as u32 > desc.Width
                || size.Height as u32 > desc.Height
                || desc.Width as u64 * desc.Height as u64 > 16_000_000
            {
                return Err("capture_geometry".into());
            }
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging = None;
            self.device
                .CreateTexture2D(&desc, None, Some(&mut staging))
                .map_err(err)?;
            let staging: ID3D11Texture2D = staging.ok_or("capture_staging")?;
            self.context.CopyResource(&staging, texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(err)?;
            let pitch = mapped.RowPitch as usize;
            let row = size.Width as usize * 4;
            let result = if mapped.pData.is_null() || pitch < row {
                Err("capture_pixels".into())
            } else {
                let bytes = std::slice::from_raw_parts(
                    mapped.pData as *const u8,
                    pitch * (size.Height as usize - 1) + row,
                );
                Bgra::from_rows(size.Width as u32, size.Height as u32, pitch, bytes)
            };
            self.context.Unmap(&staging, 0);
            result
        }
    }
}

struct Stream {
    pool: Direct3D11CaptureFramePool,
    session: windows::Graphics::Capture::GraphicsCaptureSession,
}
impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

pub fn capture(raw: &str, request: &Request, epoch: &AtomicU64) -> Result<Bgra, String> {
    let d3d = D3d::new()?;
    let interop: IGraphicsCaptureItemInterop =
        windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(err)?;
    // SAFETY: the caller verifies window/process identity before and after capture.
    let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd(raw)?) }.map_err(err)?;
    let size = item.Size().map_err(err)?;
    if size.Width <= 0 || size.Height <= 0 || size.Width as u64 * size.Height as u64 > 16_000_000 {
        return Err("capture_geometry".into());
    }
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &d3d.winrt,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        2,
        size,
    )
    .map_err(err)?;
    let session = pool.CreateCaptureSession(&item).map_err(err)?;
    let stream = Stream { pool, session };
    stream
        .session
        .SetIsCursorCaptureEnabled(false)
        .map_err(err)?;
    check(epoch, request)?;
    stream.session.StartCapture().map_err(err)?;
    // A new stream supplies a fresh first frame even when pixels did not change.
    let until = Instant::now() + Duration::from_secs(2);
    loop {
        check(epoch, request)?;
        if let Ok(frame) = stream.pool.TryGetNextFrame() {
            let result = (|| {
                let content = frame.ContentSize().map_err(err)?;
                if content != size {
                    return Err("capture_geometry".into());
                }
                let surface = frame.Surface().map_err(err)?;
                let access: IDirect3DDxgiInterfaceAccess = surface.cast().map_err(err)?;
                // SAFETY: the captured surface wraps a D3D11 texture on our device.
                let texture: ID3D11Texture2D = unsafe { access.GetInterface() }.map_err(err)?;
                d3d.read(&texture, content)
            })();
            let _ = frame.Close();
            return result;
        }
        if Instant::now() >= until {
            return Err("capture_timeout".into());
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Local-only change monitoring. Frames never enter the host transport or history.
pub struct Watch {
    d3d: D3d,
    stream: Stream,
    size: SizeInt32,
}

impl Watch {
    pub fn new(raw: &str) -> Result<Self, String> {
        let d3d = D3d::new()?;
        let interop: IGraphicsCaptureItemInterop =
            windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
                .map_err(err)?;
        let item: GraphicsCaptureItem =
            unsafe { interop.CreateForWindow(hwnd(raw)?) }.map_err(err)?;
        let size = item.Size().map_err(err)?;
        if size.Width <= 0
            || size.Height <= 0
            || size.Width as u64 * size.Height as u64 > 16_000_000
        {
            return Err("capture_geometry".into());
        }
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &d3d.winrt,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )
        .map_err(err)?;
        let session = pool.CreateCaptureSession(&item).map_err(err)?;
        let stream = Stream { pool, session };
        stream
            .session
            .SetIsCursorCaptureEnabled(false)
            .map_err(err)?;
        stream.session.StartCapture().map_err(err)?;
        Ok(Self { d3d, stream, size })
    }

    pub fn next(&self) -> Result<Option<Bgra>, String> {
        let mut newest = None;
        // Drain the bounded pool so a slow display tick cannot compare an old queued frame.
        for _ in 0..2 {
            let Ok(frame) = self.stream.pool.TryGetNextFrame() else {
                break;
            };
            let read = (|| {
                let size = frame.ContentSize().map_err(err)?;
                if size != self.size {
                    return Err("capture_geometry".into());
                }
                let access: IDirect3DDxgiInterfaceAccess =
                    frame.Surface().map_err(err)?.cast().map_err(err)?;
                let texture: ID3D11Texture2D = unsafe { access.GetInterface() }.map_err(err)?;
                self.d3d.read(&texture, size)
            })();
            let _ = frame.Close();
            newest = Some(read?);
        }
        Ok(newest)
    }
}
