"""Local face edit geometry. Only the worker needs OpenCV and NumPy."""
from PIL import Image, ImageDraw, ImageFilter


def find_face(image, role):
    import cv2
    import numpy as np
    gray = image.convert('L')
    gray.thumbnail((1600, 1600))
    detector = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_alt2.xml')
    boxes = sorted(detector.detectMultiScale(np.asarray(gray), 1.08, 5, minSize=(40, 40)),
                   key=lambda box: int(box[2])*int(box[3]), reverse=True)
    if not boxes:
        raise ValueError(f'{role}未识别到正脸，请使用清晰的单人正脸图。')
    if len(boxes)>1 and boxes[1][2] >= boxes[0][2]*.78:
        raise ValueError(f'{role}有多张大小相近的脸，请裁切后重试。')
    return tuple(round(float(n)*image.width/gray.width) for n in boxes[0])


def square(size, face, factor):
    x,y,w,h = face
    side = min(*size,round(max(w,h)*factor))
    left = max(0,min(size[0]-side,round(x+(w-side)/2)))
    top = max(0,min(size[1]-side,round(y+(h-side)/2)))
    return left,top,left+side,top+side


def prepare_faces(paths, roles):
    target, donor = roles
    with Image.open(paths[target]) as base, Image.open(paths[donor]) as reference:
        face = find_face(base,'底图')
        identity = find_face(reference,'人脸参考图')
        region = square(base.size,face,1.9)
        crop = square(reference.size,identity,1.25)
        crops = {target:region,donor:crop}
        x,y,w,h = face
        x -= region[0]
        y -= region[1]
        side = region[2]-region[0]
        mask = Image.new('L',(side,side))
        ImageDraw.Draw(mask).ellipse((x+.09*w,y+.05*h,x+.91*w,y+1.02*h),fill=255)
        return crops, mask.filter(ImageFilter.GaussianBlur(w*.04)), base.size


def merge_face(path, region, mask, result):
    with Image.open(path) as source:
        original = source.convert('RGBA')
    patch = result.convert('RGBA').resize(mask.size,Image.Resampling.LANCZOS)
    patch.putalpha(original.crop(region).getchannel('A'))
    original.paste(patch,region,mask)
    return original
