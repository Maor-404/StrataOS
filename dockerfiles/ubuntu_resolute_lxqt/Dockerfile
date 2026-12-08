# syntax=docker/dockerfile:1
FROM --platform=linux/amd64 ubuntu:26.04

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

# Zero-Bloat dpkg / apt configuration (exclude man pages, docs, recommends, and snap/bloat suites)
RUN mkdir -p /etc/dpkg/dpkg.cfg.d /etc/apt/apt.conf.d /etc/apt/preferences.d /usr/share/qt5 /usr/share/qt6 /usr/share/hunspell \
 && printf 'path-exclude /usr/share/doc/*\npath-include /usr/share/doc/*/copyright\npath-exclude /usr/share/man/*\npath-exclude /usr/share/groff/*\npath-exclude /usr/share/info/*\npath-exclude /usr/share/lintian/*\npath-exclude /usr/share/linda/*\npath-exclude /usr/share/locale/*\npath-include /usr/share/locale/en*\npath-include /usr/share/locale/locale.alias\n' > /etc/dpkg/dpkg.cfg.d/01_nodoc \
 && printf 'APT::Install-Recommends "false";\nAPT::Install-Suggests "false";\n' > /etc/apt/apt.conf.d/99norecommends \
 && printf 'Package: snapd cloud-init plymouth* ubuntu-advantage-tools ubuntu-pro-client libreoffice* firefox* thunderbird* cups*\nPin: release *\nPin-Priority: -1\n' > /etc/apt/preferences.d/00-zero-bloat

# Purge any pre-seeded bloat and install 64-bit Ubuntu 26.04 + LXQt 2.3 Native Wayland (labwc) + Extra Apps
RUN apt-get update \
 && (apt-get purge -y --auto-remove snapd cloud-init 'plymouth*' ubuntu-advantage-tools 'libreoffice*' 'firefox*' 'thunderbird*' 'cups*' 2>/dev/null || true) \
 && apt-get install -y --no-install-recommends \
    adwaita-qt6 \
    bash \
    btop \
    ca-certificates \
    curl \
    dbus-x11 \
    falkon \
    fastfetch \
    featherpad \
    fonts-dejavu-core \
    fonts-inter \
    fonts-jetbrains-mono \
    git \
    htop \
    kde-style-breeze \
    labwc \
    lximage-qt \
    lxqt-archiver \
    lxqt-config \
    lxqt-core \
    lxqt-panel \
    lxqt-qtplugin \
    lxqt-session \
    lxqt-themes \
    lxqt-wayland-session \
    mpv \
    neovim \
    papirus-icon-theme \
    passwd \
    pcmanfm-qt \
    procps \
    python3 \
    qpdfview \
    qps \
    qterminal \
    sudo \
    tmux \
    xwayland \
 && rm -rf /usr/share/icons/ePapirus* /usr/share/icons/Papirus-Light \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

# Ensure D-Bus machine-id, socket dir, and crisp fontconfig cache
RUN mkdir -p /var/lib/dbus /run/dbus /tmp/.X11-unix /var/cache/fontconfig \
 && dbus-uuidgen --ensure=/etc/machine-id \
 && ln -sf /etc/machine-id /var/lib/dbus/machine-id \
 && chmod 1777 /tmp /tmp/.X11-unix \
 && fc-cache -f

# Create non-root user `strata` (uid 1000, password `strata`, passwordless sudo)
RUN if id -u 1000 >/dev/null 2>&1; then userdel -r "$(id -nu 1000)" || true; fi \
 && for g in sudo video input tty; do groupadd -f "$g"; done \
 && useradd -m -u 1000 -s /bin/bash -G sudo,video,input,tty strata \
 && echo "strata:strata" | chpasswd \
 && echo "root:strata" | chpasswd \
 && mkdir -p /etc/sudoers.d \
 && echo "strata ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/strata \
 && chmod 0440 /etc/sudoers.d/strata

# StrataOS Ubuntu 26.04 ("Resolute Raccoon") Branding + Fastfetch/Stratafetch Identity
RUN cat <<'EOF' > /etc/os-release
PRETTY_NAME="Ubuntu 26.04 LTS (Resolute Raccoon) — StrataOS Wayland"
NAME="Ubuntu"
VERSION_ID="26.04"
VERSION="26.04 LTS (Resolute Raccoon)"
VERSION_CODENAME=resolute
ID=ubuntu
ID_LIKE=debian
HOME_URL="https://strata-os.pages.dev/"
SUPPORT_URL="https://github.com/Maor-404/StrataOS"
EOF

# Modern Dark Glass LXQt 2.3 (Graphite + Papirus-Dark + fancymenu Centered Floating Dock + labwc Wayland)
RUN mkdir -p \
    /etc/xdg/lxqt/wayland \
    /home/strata/.config/lxqt/wayland \
    /home/strata/.config/labwc \
    /home/strata/.config/pcmanfm-qt/lxqt \
    /home/strata/.config/qterminal.org \
    /home/strata/Desktop

RUN cat <<'EOF' > /etc/xdg/lxqt/lxqt.conf
[General]
__userfile__=true
icon_follow_color_scheme=true
icon_theme=Papirus-Dark
single_click_activate=false
theme=Graphite

[Qt]
font="Inter,10,-1,5,50,0,0,0,0,0"
style=Breeze

[Palette]
alternate_base_color=#27272a
base_color=#1f1f1f
button_color=#27272a
button_text_color=#f4f4f5
highlight_color=#38bdf8
highlighted_text_color=#090d16
link_color=#38bdf8
link_visited_color=#7dd3fc
text_color=#f4f4f5
window_color=#1f1f1f
window_text_color=#f4f4f5
EOF

RUN cat <<'EOF' > /etc/xdg/lxqt/session.conf
[General]
__userfile__=true
window_manager=labwc

[Environment]
QT_QPA_PLATFORM=wayland;xcb
QT_QPA_PLATFORMTHEME=lxqt
QT_STYLE_OVERRIDE=Breeze
QT_WAYLAND_DISABLE_WINDOWDECORATION=1
XDG_CURRENT_DESKTOP=LXQt
XDG_SESSION_TYPE=wayland
EOF

RUN cat <<'EOF' > /etc/xdg/lxqt/wayland/lxqt-wayland-session.conf
[General]
__userfile__=true
compositor=labwc
screenlock=swaylock
EOF

RUN cat <<'EOF' > /etc/xdg/lxqt/panel.conf
[General]
__userfile__=true
panels=panel1

[panel1]
alignment=0
animation-duration=120
background-color=@Variant(\0\0\0\x43\x1\xff\xff\x1f\x1f\x1f\x1f\x1f\x1f\0\0)
background-opacity=85
desktop=0
font-color=@Variant(\0\0\0\x43\x1\xff\xff\xf4\xf4\xf4\xf4\xf5\xf5\0\0)
hidable=false
iconSize=24
lineCount=1
panelSize=46
plugins=fancymenu, quicklaunch, taskbar, spacer, statusnotifier, worldclock
position=Bottom
reserve-space=false
width=68
width-percent=true

[fancymenu]
type=fancymenu
text=Apps
showText=false
icon=/usr/share/icons/Papirus-Dark/32x32/places/start-here.svg
clear-search-on-hide=true

[quicklaunch]
type=quicklaunch
apps\1\desktop=/usr/share/applications/qterminal.desktop
apps\2\desktop=/usr/share/applications/pcmanfm-qt.desktop
apps\3\desktop=/usr/share/applications/featherpad.desktop
apps\4\desktop=/usr/share/applications/falkon.desktop
apps\5\desktop=/usr/share/applications/btop.desktop
apps\size=5

[taskbar]
type=taskbar
buttonStyle=Icon
groupingEnabled=true
raiseOnCurrentDesktop=true

[spacer]
type=spacer
size=10
spaceType=invisible

[statusnotifier]
type=statusnotifier

[worldclock]
type=worldclock
formatType=short-timeonly
EOF

# Mirror LXQt Neo Graphite configuration into /home/strata/.config/lxqt/
RUN cp /etc/xdg/lxqt/lxqt.conf /home/strata/.config/lxqt/lxqt.conf \
 && cp /etc/xdg/lxqt/session.conf /home/strata/.config/lxqt/session.conf \
 && cp /etc/xdg/lxqt/panel.conf /home/strata/.config/lxqt/panel.conf \
 && cp /etc/xdg/lxqt/wayland/lxqt-wayland-session.conf /home/strata/.config/lxqt/wayland/lxqt-wayland-session.conf

# labwc Neo Dark Glass compositor & window border configuration
RUN cat <<'EOF' > /home/strata/.config/labwc/themerc
window.active.title.bg.color: #27272a
window.active.label.text.color: #f4f4f5
window.active.border.color: #38bdf8
window.inactive.title.bg.color: #1f1f1f
window.inactive.label.text.color: #a1a1aa
window.inactive.border.color: #3f3f46
border.width: 1
padding.height: 6
cornerRadius: 12
menu.items.bg.color: #27272a
menu.items.text.color: #f4f4f5
menu.items.active.bg.color: #38bdf8
menu.items.active.text.color: #090d16
EOF

RUN cat <<'EOF' > /home/strata/.config/labwc/rc.xml
<?xml version="1.0"?>
<labwc_config>
  <core>
    <gap>8</gap>
    <decoration>server</decoration>
  </core>
  <theme>
    <name>Custom</name>
    <cornerRadius>12</cornerRadius>
    <font name="Inter" size="10" />
  </theme>
  <keyboard>
    <default />
    <keybind key="C-A-t">
      <action name="Execute" command="qterminal" />
    </keybind>
  </keyboard>
</labwc_config>
EOF

# Clean #1F1F1F Neo desktop wallpaper + crisp JetBrains Mono terminal profile
RUN cat <<'EOF' > /home/strata/.config/pcmanfm-qt/lxqt/settings.conf
[Desktop]
WallpaperMode=color
BgColor=#1f1f1f
FgColor=#f4f4f5
ShadowColor=#000000
Font="Inter,10,-1,5,50,0,0,0,0,0"
ShowHidden=false
EOF

RUN cat <<'EOF' > /home/strata/.config/qterminal.org/qterminal.ini
[General]
ApplicationTransparency=8
ColorScheme=DarkPastels
ConfirmMultilinePaste=false
FontFamily=JetBrains Mono
FontSize=11
HistoryLimited=true
HistoryLimitedTo=4000
ScrollbarPosition=2
TerminalMargin=6
TerminalTransparency=6
EOF

# Native Wayland LXQt 2.3 launcher
RUN cat <<'EOF' > /usr/local/bin/strata-wayland-session
#!/bin/bash
set -e
export HOME=/home/strata
export USER=strata
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-strata}"
mkdir -p "$XDG_RUNTIME_DIR" && chmod 700 "$XDG_RUNTIME_DIR"
export XDG_CURRENT_DESKTOP=LXQt
export XDG_SESSION_TYPE=wayland
export QT_QPA_PLATFORM=wayland;xcb
export QT_QPA_PLATFORMTHEME=lxqt
export QT_STYLE_OVERRIDE=Breeze
exec dbus-run-session -- startlxqtwayland
EOF
RUN chmod +x /usr/local/bin/strata-wayland-session

RUN cat <<'EOF' > /home/strata/.bashrc
export PS1='\[\033[1;36m\]\u@strataos-64\[\033[0m\]:\[\033[1;34m\]\w\[\033[0m\]\$ '
export TERM=xterm-256color
alias ll='ls -la --color=auto'
alias ls='ls --color=auto'
EOF

# Enforce Zero-Bloat cleanup & verify zero forbidden bloat packages
COPY scripts/optimize_rootfs.py /tmp/optimize_rootfs.py
RUN python3 /tmp/optimize_rootfs.py --rootfs / && rm -f /tmp/optimize_rootfs.py \
 && chown -R strata:strata /home/strata

WORKDIR /home/strata
CMD ["/bin/bash"]
