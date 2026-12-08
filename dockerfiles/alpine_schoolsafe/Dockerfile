FROM --platform=linux/amd64 alpine:3.21

RUN apk add --no-cache \
    bash \
    busybox-extras \
    ca-certificates \
    curl \
    fastfetch \
    git \
    htop \
    neovim \
    python3 \
    shadow \
    sudo \
    tmux \
 && rm -rf /var/cache/apk/* /usr/share/man/* /tmp/*

RUN if id -u 1000 >/dev/null 2>&1; then userdel -r "$(id -nu 1000)" || true; fi \
 && useradd -m -u 1000 -s /bin/bash strata \
 && echo "strata:strata" | chpasswd \
 && mkdir -p /etc/sudoers.d /home/strata \
 && echo "strata ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/strata \
 && chmod 0440 /etc/sudoers.d/strata \
 && chown -R strata:strata /home/strata

RUN cat <<'EOF' > /etc/os-release
PRETTY_NAME="Alpine Linux 3.21 (64-Bit SchoolSafe Tier — StrataOS)"
NAME="Alpine Linux"
VERSION_ID="3.21"
ID=alpine
HOME_URL="https://strata-os.pages.dev/"
EOF

WORKDIR /home/strata
CMD ["/bin/bash"]
