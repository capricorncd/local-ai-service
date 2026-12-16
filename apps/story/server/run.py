import argparse
import os
import errno
import socket
import logging
from pathlib import Path
import uvicorn
from app import create_app

def run_desktop(app, host, port, port_file):
    # Keep ownership of the chosen port until Uvicorn takes over the same socket.
    family = socket.AF_INET6 if ':' in host else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as listener:
        try:
            listener.bind((host, port))
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE and getattr(exc, 'winerror', None) != 10048:
                raise
            listener.bind(('::1' if family == socket.AF_INET6 else '127.0.0.1', 0))
            logging.getLogger('uvicorn.error').warning('Desktop API port %s is busy, using %s', port, listener.getsockname()[1])
        temporary = port_file.with_suffix('.tmp')
        temporary.write_text(str(listener.getsockname()[1]), encoding='ascii')
        temporary.replace(port_file)
        try:
            uvicorn.Server(uvicorn.Config(app, access_log=False)).run(sockets=[listener])
        finally:
            port_file.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default=os.environ.get('LOCAL_AI_HOST', '127.0.0.1'),
                        help='Bind address (LOCAL_AI_HOST); use 0.0.0.0 for LAN access')
    parser.add_argument('--cors-origin', action='append',
                        default=[origin.strip() for origin in os.environ.get('LOCAL_AI_CORS_ORIGINS', '').split(',') if origin.strip()],
                        help='Additional browser origin; repeat as needed (LOCAL_AI_CORS_ORIGINS: comma-separated)')
    parser.add_argument('--port', type=int, default=19878)
    parser.add_argument('--data-dir', type=Path, default=Path(__file__).resolve().parents[3] / 'data/story')
    parser.add_argument('--desktop-port-file', type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    app = create_app(args.data_dir, cors_origins=args.cors_origin)
    if args.desktop_port_file:
        run_desktop(app, args.host, args.port, args.desktop_port_file)
    else:
        uvicorn.run(app, host=args.host, port=args.port, access_log=False)
