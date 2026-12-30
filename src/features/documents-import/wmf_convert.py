import io
import sys


def main() -> int:
    data = sys.stdin.buffer.read()
    try:
        from PIL import Image
    except Exception as exc:  # pragma: no cover - optional dependency
        sys.stderr.write(f"Pillow tidak tersedia: {exc}\n")
        return 2
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA")
        output = io.BytesIO()
        image.save(output, format="PNG")
        sys.stdout.buffer.write(output.getvalue())
        return 0
    except Exception as exc:  # pragma: no cover - platform dependent
        sys.stderr.write(f"Konversi gambar gagal: {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
