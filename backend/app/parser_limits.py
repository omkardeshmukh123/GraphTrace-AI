"""Apply OS memory limits inside the disposable parser before loading plugins."""

import sys


def default_parser_memory_mb():
    # Linux RLIMIT_AS counts V8's virtual address reservations, even untouched pages.
    return 2048 if sys.platform == "linux" else 1024


def apply_limit(megabytes):
    size = megabytes * 1024 * 1024
    if sys.platform == "win32":
        _windows_job(size)
    elif sys.platform == "linux":
        import resource
        _, hard = resource.getrlimit(resource.RLIMIT_AS)
        cap = size if hard == resource.RLIM_INFINITY else min(size, hard)
        resource.setrlimit(resource.RLIMIT_AS, (cap, cap))


def _windows_job(size):
    import ctypes as ct
    from ctypes import wintypes as w

    class Basic(ct.Structure):
        _fields_ = [("process_time", ct.c_longlong), ("job_time", ct.c_longlong),
                    ("flags", w.DWORD), ("minimum", ct.c_size_t), ("maximum", ct.c_size_t),
                    ("active", w.DWORD), ("affinity", ct.c_size_t),
                    ("priority", w.DWORD), ("scheduling", w.DWORD)]

    class Extended(ct.Structure):
        _fields_ = [("basic", Basic), ("io", ct.c_ulonglong * 6),
                    ("process_memory", ct.c_size_t), ("job_memory", ct.c_size_t),
                    ("peak_process", ct.c_size_t), ("peak_job", ct.c_size_t)]

    kernel = ct.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [ct.c_void_p, w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE, ct.c_int, ct.c_void_p, w.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    kernel.CloseHandle.argtypes = [w.HANDLE]
    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise ct.WinError(ct.get_last_error())
    limits = Extended()
    # JOB_MEMORY and KILL_ON_JOB_CLOSE. Only this worker holds the handle.
    limits.basic.flags = 0x200 | 0x2000
    limits.job_memory = size
    if not (kernel.SetInformationJobObject(job, 9, ct.byref(limits), ct.sizeof(limits))
            and kernel.AssignProcessToJobObject(job, w.HANDLE(-1))):
        error = ct.WinError(ct.get_last_error())
        kernel.CloseHandle(job)
        raise error
    # Keep the raw handle open until worker exit so its compiler children exit too.
