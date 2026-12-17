"""Reuse the built single-file tools in the workspace and the MV3 extension."""

from pathlib import Path
from shutil import copyfile


def build_editors(src: Path, output: Path):
    dest = output / 'editors'
    dest.mkdir(parents=True, exist_ok=True)
    files = ['editor.js', 'editor.css', 'layout.css', 'media.js', 'office-history.js', 'media-history.js', 'preserve.js']
    for name in files:
        copyfile(src / 'workspace' / name, dest / name)

    # Keep the standalone apps unchanged. The workspace supplies its own shell
    # and classic external scripts so it also works under file:// and MV3 CSP.
    shell = (src / 'shell.html').read_text()
    prelude = shell.split('<script>')[1].split('{{script}}')[0]
    media = ('pixel', 'cut', 'play')
    for tool in ('write', 'grid', 'slides', *media):
        files.extend([f'{tool}.html', f'{tool}.js'])
        page = (src.parent / 'docs' / 'apps' / f'{tool}.html').read_text()
        markup, script = page.split('<script>')
        if not script.startswith(prelude):
            raise ValueError(f'Outdated {tool} app: build the standalone tools first')
        app = script[len(prelude):].split('</script>')[0]
        if tool not in media:
            legacy = {'write': 'doc.js', 'grid': 'xls.js', 'slides': 'ppt.js'}
            modules = ['compound.js', legacy[tool]]
            if tool == 'slides':
                modules.insert(1, 'layout.js')
                modules.append('ppt-save.js')
            for module in modules:
                app += '\n' + (src / 'workspace' / module).read_text()
        (dest / f'{tool}.js').write_text("'use strict';\n" + app.rstrip() + '\n')

        head, body = markup.split('<header>')
        head = head.replace("script-src 'unsafe-inline'", "script-src 'self'")
        head = head.replace("style-src 'unsafe-inline'", "style-src 'self' 'unsafe-inline'")
        body = body.split('</header>')[1].strip()
        layout = '<link rel="stylesheet" href="layout.css">\n' if tool == 'slides' else ''
        adapter = '<script src="media.js"></script>\n' if tool in media else ''
        if tool != 'play':
            history = 'media' if tool in media else 'office'
            adapter += f'<script src="{history}-history.js"></script>\n'
        if tool in ('write', 'grid'):
            adapter += '<script src="preserve.js"></script>\n'
        (dest / f'{tool}.html').write_text(
            f'{head}<body data-tool="{tool}">\n{body}\n'
            '<link rel="stylesheet" href="editor.css">\n'
            f'{layout}<script src="editor.js"></script>\n{adapter}'
            f'<script src="{tool}.js"></script>\n</body>\n</html>\n')
    return [f'editors/{name}' for name in files]
