"""Memory reclamation helpers for Python, CUDA, and Linux glibc arenas.

Python's ``gc.collect()`` frees cyclic references back to pymalloc/glibc, but
glibc frequently holds onto freed heap pages in thread arenas instead of
returning them to the kernel. Calling ``malloc_trim(0)`` on Linux instructs
glibc to release free top-of-heap pages back to the OS.
"""
import ctypes
import gc
import sys

_libc_trim = None
_libc_checked = False


def trim_malloc():
    """Return unused glibc heap pages to the OS on Linux. No-op elsewhere."""
    global _libc_trim, _libc_checked
    if not sys.platform.startswith('linux'):
        return False
    if not _libc_checked:
        _libc_checked = True
        try:
            libc = ctypes.CDLL('libc.so.6')
            fn = getattr(libc, 'malloc_trim', None)
            if fn is not None:
                fn.argtypes = [ctypes.c_size_t]
                fn.restype = ctypes.c_int
                _libc_trim = fn
        except Exception:  # noqa: BLE001
            _libc_trim = None
    if _libc_trim is None:
        return False
    try:
        _libc_trim(0)
        return True
    except Exception:  # noqa: BLE001
        return False


def clear_cuda_cache():
    """Release cached PyTorch CUDA allocator blocks without importing torch."""
    torch = sys.modules.get('torch')
    if torch is None:
        return False
    try:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            return True
    except Exception:  # noqa: BLE001
        pass
    return False


def release_memory():
    """Run Python GC, empty PyTorch CUDA cache (if loaded), and trim glibc."""
    gc.collect()
    clear_cuda_cache()
    trim_malloc()
