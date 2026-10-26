from constants import ClientType
from utils import extract_access_token, implicit_login_url

TOKEN = "abcdefghij0123456789klmnopqrst"

assert extract_access_token(
    f"https://www.twitch.tv/#access_token={TOKEN}&scope=&token_type=bearer"
) == TOKEN
assert extract_access_token(f"  {TOKEN}\n") == TOKEN
assert extract_access_token("https://www.twitch.tv/") is None
assert extract_access_token("") is None
assert extract_access_token("not a token") is None
# the URL Twitch's own /oauth2/authorize?response_type=token redirects to (checked 2026-10-26)
assert implicit_login_url(ClientType.ANDROID_APP.CLIENT_ID) == (
    "https://www.twitch.tv/login?client_id=kd1unb4b3q4t58fwlpcbzcbnm76a8fp&redirect_params="
    "client_id%3Dkd1unb4b3q4t58fwlpcbzcbnm76a8fp%26redirect_uri%3Dhttps%253A%252F%252F"
    "www.twitch.tv%252F%26response_type%3Dtoken"
)
print("ok")
