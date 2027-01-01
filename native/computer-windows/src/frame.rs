//! Single-window pixel conversion, adapted from Freefall frame.rs (see NOTICE.md).

#[derive(Clone)]
pub struct Bgra {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Bgra {
    pub fn from_rows(width: u32, height: u32, pitch: usize, src: &[u8]) -> Result<Self, String> {
        let row = width as usize * 4;
        if width == 0
            || height == 0
            || width as u64 * height as u64 > 16_000_000
            || pitch < row
            || src.len() < pitch * (height as usize - 1) + row
        {
            return Err("invalid_pixels".into());
        }
        let mut data = Vec::with_capacity(row * height as usize);
        for y in 0..height as usize {
            data.extend_from_slice(&src[y * pitch..y * pitch + row]);
        }
        Ok(Self {
            width,
            height,
            data,
        })
    }

    pub fn fit(self, edge: u32) -> Self {
        let longest = self.width.max(self.height);
        if longest <= edge {
            return self;
        }
        let width = (self.width as u64 * edge as u64 / longest as u64).max(1) as u32;
        let height = (self.height as u64 * edge as u64 / longest as u64).max(1) as u32;
        let mut data = vec![0; width as usize * height as usize * 4];
        for y in 0..height {
            for x in 0..width {
                let sx = x as u64 * self.width as u64 / width as u64;
                let sy = y as u64 * self.height as u64 / height as u64;
                let start = (sy as usize * self.width as usize + sx as usize) * 4;
                let dest = (y as usize * width as usize + x as usize) * 4;
                data[dest..dest + 4].copy_from_slice(&self.data[start..start + 4]);
            }
        }
        Self {
            width,
            height,
            data,
        }
    }
}

pub fn to_bgr24(img: &Bgra) -> (u32, Vec<u8>) {
    let stride = img.width * 3;
    let mut rows = Vec::with_capacity(stride as usize * img.height as usize);
    for pixel in img.data.chunks_exact(4) {
        rows.extend_from_slice(&pixel[..3]);
    }
    (stride, rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pitched_rows_and_portrait_resize_are_bounded() {
        let image = Bgra::from_rows(1, 2, 8, &[1, 2, 3, 255, 0, 0, 0, 0, 4, 5, 6, 255]).unwrap();
        assert_eq!(to_bgr24(&image), (3, vec![1, 2, 3, 4, 5, 6]));
        let resized = image.fit(1);
        assert_eq!((resized.width, resized.height), (1, 1));
        assert!(Bgra::from_rows(1, 2, 8, &[0; 11]).is_err());
        assert!(Bgra::from_rows(0, 0, 0, &[]).is_err());
    }
}
