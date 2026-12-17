"""Bounded retries for safe reads. Never persist a response, query or command line."""

import re
import time


class ReadFailure(RuntimeError):
    def __init__(self, reason, *, transient=False, retry_after=0, retries=2):
        super().__init__(reason)
        self.transient = transient
        self.retry_after = retry_after
        self.retries = retries


def read_with_retry(read, label, events):
    for attempt, delay in enumerate((15, 45, 0), start=1):
        try:
            return read()
        except ReadFailure as error:
            wait = max(delay, error.retry_after) if delay and error.transient and attempt <= error.retries else 0
            # Do not retry earlier than requested or wait indefinitely.
            if wait > 90:
                wait = 0
            if events is not None:
                events.append(dict(check=label, attempt=attempt, reason=str(error), wait_seconds=wait))
            if not wait:
                raise RuntimeError(f"{label}: {error} (attempt {attempt})") from None
            time.sleep(wait)


def command_failure(args, result, label):
    if args[0] == "curl":
        return ReadFailure(f"curl exit {result.returncode}",
                           transient=result.returncode in (6, 7, 18, 28, 52, 55, 56, 92))
    if args[1:3] == ("d1", "execute"):
        # Wrangler --json places API errors on stdout or stderr depending on version.
        match = re.search(r'\[code: (\d{4,6})\]|"code"\s*:\s*(\d{4,6})\b',
                          result.stdout + "\n" + result.stderr)
        if match:
            code = match[1] or match[2]
            if code == "10000":
                # A single same-session confirmation for intermittent rejection.
                # No credential changes and never replay a write.
                return ReadFailure("D1 code 10000 (authentication)", transient=True, retry_after=45, retries=1)
            return ReadFailure(f"D1 code {code}" + (" (overloaded)" if code == "7429" else ""),
                               transient=code == "7429")
    return RuntimeError(f"{label} exited {result.returncode}")


def check_response(headers, *, require_d1):
    # Check only the final response, even when a proxy sent its own status first.
    blocks = re.split(r"^HTTP/\S+ (\d{3})", headers, flags=re.M)
    if len(blocks) < 3:
        raise ReadFailure("no HTTP status")
    status, fields = int(blocks[-2]), blocks[-1]
    d1 = bool(re.search(r"^x-directory-project-source:\s*d1\s*$", fields, re.I | re.M))
    if status != 200 or require_d1 and not d1:
        after = re.search(r"^retry-after:[ \t]*([^\r\n]+)", fields, re.I | re.M)
        retry_after = 0
        if after:
            value = after[1].strip()
            retry_after = int(value) if re.fullmatch(r"[0-9]{1,6}", value) else 91
        reason = f"HTTP {status}"
        if require_d1:
            reason += f", D1 header {'present' if d1 else 'missing or invalid'}"
        raise ReadFailure(reason, transient=status in (408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524),
                          retry_after=retry_after)
