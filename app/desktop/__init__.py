"""Native Linux app: a GTK 4 window that shows the assistant's own UI through WebKitGTK.

The window renders exactly the same HTML/CSS/JS as the web version (app/ui/static), served by the
same request handler on a private 127.0.0.1 port inside this process, so the look is identical and
there is one UI to maintain. Nothing opens in a browser.
"""
