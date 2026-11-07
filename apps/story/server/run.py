import argparse
import os
from pathlib import Path
import uvicorn
from app import create_app

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default=os.environ.get('LOCAL_AI_HOST', '127.0.0.1'),
                        help='Bind address (LOCAL_AI_HOST); use 0.0.0.0 for LAN access')
    parser.add_argument('--cors-origin', action='append',
                        default=[origin.strip() for origin in os.environ.get('LOCAL_AI_CORS_ORIGINS', '').split(',') if origin.strip()],
                        help='Additional browser origin; repeat as needed (LOCAL_AI_CORS_ORIGINS: comma-separated)')
    parser.add_argument('--port', type=int, default=19878)
    parser.add_argument('--data-dir', type=Path, default=Path(__file__).resolve().parents[3] / 'data/story')
    args = parser.parse_args()
    uvicorn.run(create_app(args.data_dir, cors_origins=args.cors_origin), host=args.host, port=args.port, access_log=False)
