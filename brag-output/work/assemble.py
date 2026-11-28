import json, os, shutil
log = json.load(open('timeline-log.json'))
expect = {'Dashboard': '/dashboard', 'Positions': '/positions', 'Transactions': '/transactions', 'Income': '/income'}
rows = {e['f']: e for e in log if 'event' not in e}
N = 705
POSTER = 192
os.makedirs('final', exist_ok=True)
for f in os.listdir('final'):
    os.remove(os.path.join('final', f))
src = []
for f in range(N):
    e = rows[f]
    use = f
    if e.get('name') in expect and expect[e['name']] != e['path'] and f > 0:
        use = src[-1]  # blank cut frame: hold the previous frame
        print('hold', f, '<-', use)
    src.append(use)
src[0] = POSTER
for i, f in enumerate(src):
    os.link(f'frames/f_{f:05d}.png', f'final/{i:05d}.png')
shutil.copy(f'frames/f_{POSTER:05d}.png', 'poster.png')
print('frames', len(src))
