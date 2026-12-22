//! Durable APFS evidence from a directory descriptor inherited as fd 3.
pub fn run(args: &[String]) -> Result<(), String> {
    if !args.is_empty() {
        return Err("namespace-identity expects inherited directory fd 3".into());
    }
    #[cfg(target_os = "macos")]
    return darwin::probe();
    #[cfg(not(target_os = "macos"))]
    Err("namespace-identity requires APFS on Darwin".into())
}

#[cfg(target_os = "macos")]
mod darwin {
    use std::{ffi::CStr, io, mem};
    pub fn probe() -> Result<(), String> {
        let fd = 3;
        let mut st: libc::stat = unsafe { mem::zeroed() };
        let mut fs: libc::statfs = unsafe { mem::zeroed() };
        if unsafe { libc::fstat(fd, &mut st) } != 0 || unsafe { libc::fstatfs(fd, &mut fs) } != 0 {
            return Err(io::Error::last_os_error().to_string());
        }
        if st.st_mode & libc::S_IFMT != libc::S_IFDIR
            || unsafe { CStr::from_ptr(fs.f_fstypename.as_ptr()) }.to_bytes() != b"apfs"
        {
            return Err("namespace identity requires an APFS directory".into());
        }
        let mut attrs: libc::attrlist = unsafe { mem::zeroed() };
        attrs.bitmapcount = 5;
        attrs.volattr = libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID;
        let mut bytes = [0u8; 20];
        if unsafe {
            libc::fgetattrlist(
                fd,
                (&mut attrs as *mut libc::attrlist).cast(),
                bytes.as_mut_ptr().cast(),
                bytes.len(),
                0,
            )
        } != 0
        {
            return Err(io::Error::last_os_error().to_string());
        }
        if u32::from_ne_bytes(bytes[..4].try_into().unwrap()) != 20
            || bytes[4..].iter().all(|b| *b == 0)
        {
            return Err("invalid APFS volume UUID".into());
        }
        let volume: String = bytes[4..].iter().map(|b| format!("{b:02x}")).collect();
        attrs.volattr = libc::ATTR_VOL_INFO | libc::ATTR_VOL_CAPABILITIES;
        let mut caps = [0u8; 36];
        if unsafe {
            libc::fgetattrlist(
                fd,
                (&mut attrs as *mut libc::attrlist).cast(),
                caps.as_mut_ptr().cast(),
                caps.len(),
                0,
            )
        } != 0
            || u32::from_ne_bytes(caps[0..4].try_into().unwrap()) != 36
            || u32::from_ne_bytes(caps[4..8].try_into().unwrap()) & 1 == 0
            || u32::from_ne_bytes(caps[20..24].try_into().unwrap()) & 1 == 0
        {
            return Err("APFS persistent object IDs unavailable".into());
        }
        let mut boot: libc::timeval = unsafe { mem::zeroed() };
        let mut len = mem::size_of_val(&boot);
        if unsafe {
            libc::sysctlbyname(
                b"kern.boottime\0".as_ptr().cast(),
                (&mut boot as *mut libc::timeval).cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        } != 0
        {
            return Err(io::Error::last_os_error().to_string());
        }
        if len != mem::size_of_val(&boot)
            || boot.tv_sec <= 0
            || !(0..1_000_000).contains(&boot.tv_usec)
        {
            return Err("invalid boot time".into());
        }
        let boot_ns = i128::from(boot.tv_sec) * 1_000_000_000 + i128::from(boot.tv_usec) * 1000;
        println!(
            "{}",
            serde_json::json!({"volume": volume, "bootNs": boot_ns.to_string()})
        );
        Ok(())
    }
}
