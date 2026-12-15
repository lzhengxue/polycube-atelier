#!/usr/bin/env bash
# Build the native C++20 polycube engine into engine/bin/polycube-engine.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SRC_DIR="$PROJECT_DIR/engine/src"
OUT_DIR="$PROJECT_DIR/engine/bin"
OUT="$OUT_DIR/polycube-engine"

mkdir -p "$OUT_DIR"

CXX="${CXX:-}"
if [ -z "$CXX" ]; then
  if command -v clang++ >/dev/null 2>&1; then
    CXX="clang++"
  elif command -v g++ >/dev/null 2>&1; then
    CXX="g++"
  else
    echo "build_engine.sh: 未找到 clang++/g++ 编译器" >&2
    exit 1
  fi
fi

FLAGS=(-std=c++20 -O3 -pthread -DNDEBUG)
# -march=native is part of the reference build; skip it if the toolchain rejects it.
if "$CXX" -march=native -x c++ - -o /dev/null >/dev/null 2>&1 <<'EOF'
int main(){return 0;}
EOF
then
  FLAGS+=(-march=native)
fi

echo "[build_engine] $CXX ${FLAGS[*]} -I$SRC_DIR $SRC_DIR/main.cpp -o $OUT"
"$CXX" "${FLAGS[@]}" -I"$SRC_DIR" "$SRC_DIR/main.cpp" -o "$OUT"
chmod +x "$OUT"
echo "[build_engine] 已构建 $OUT"
"$OUT" --version
