# Research directory uptime

The GitHub check in [research-uptime.yml](../.github/workflows/research-uptime.yml)
remains an independent probe. GitHub recorded four scheduled runs per UTC day
on December 21–25, 2026, despite the ten-minute schedule. Use the local timer
below for a second vantage point. Both require HTTP 200, the “What’s new”
heading and no “Directory temporarily unavailable” text. Each makes up to
three attempts with a 15-second curl limit and ten seconds between attempts.
The local probe also limits downloads to 4 MiB and never follows redirects.

## Operator procedure

Register only after the BuilderBob service review. Run as builderbob from
a verified checkout on Samsung. Confirm the destination paths are unused on
first installation. For an update, compare the existing files and preserve
the previous copies before replacement. No tokens or environment files are
needed. The dedicated directory stores a copy of the reviewed script and
the latest result independently of any temporary checkout.

```bash
destination=/workspace/build/builderbob/tvd-directory-uptime
install -d -m 0700 "$destination"
install -m 0600 ops/directory_uptime.py "$destination/"
systemd-analyze --user verify ops/systemd/valley-desk-uptime.{service,timer}
install -m 0600 ops/systemd/valley-desk-uptime.{service,timer} "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user start valley-desk-uptime.service
systemctl --user enable --now valley-desk-uptime.timer
systemctl --user list-timers valley-desk-uptime.timer
```

The timer runs at minutes 02, 12, 22, 32, 42 and 52 UTC. Check the journal
after two intervals. The timer needs a running user manager and network.
The service reports failures and gaps to the local journal only. It cannot
report a stopped machine until the user manager resumes. A separate monitor
can poll the read-only status command below and treat nonzero as an alert.

```bash
journalctl --user -u valley-desk-uptime.service --since '1 hour ago'
cd /workspace/build/builderbob/tvd-directory-uptime
/usr/bin/python3 -I -B directory_uptime.py latest.json --status
```

Status exits 0 for a fresh passing result, 1 for a recent failure and 2
for missing, invalid, future-dated or older-than-13-minute state. A gap
before a recovered check is logged at error priority and recorded in the
result. The state contains timestamps and outcomes only. To suspend the
local check, disable the timer with `systemctl --user disable --now
valley-desk-uptime.timer`. Leave the GitHub probe enabled.

Run the offline checks with
`python3 -B -m unittest discover -s ops -p 'test_daily_uptime.py'`.
They are also collected by the daily refresh test job in CI.
