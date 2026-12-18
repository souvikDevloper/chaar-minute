"""Generate the offline coaching clips with Amazon Polly (Kajal, neural; hi-IN and en-IN).
Used when the live voice coach is unreachable (no data) or a line is filtered."""
import boto3, pathlib, sys
out = pathlib.Path(sys.argv[1])
polly = boto3.client("polly", region_name="ap-south-1")
lines = {
    "safe":     ("जगह सुरक्षित है? उनके कंधे थपथपाकर ज़ोर से पुकारिए।", "Is it safe? Tap their shoulders and shout."),
    "check":    ("क्या वे जवाब दे रहे हैं? क्या उनकी छाती सामान्य रूप से ऊपर-नीचे हो रही है?", "Are they responding? Is their chest rising normally?"),
    "call108":  ("किसी से 108 पर कॉल करवाइए, और फ़ोन स्पीकर पर रखिए।", "Ask someone to call 108, and put the phone on speaker."),
    "hands":    ("छाती के बीच में दोनों हथेलियाँ एक के ऊपर एक रखिए, बाँहें सीधी।", "Place both palms in the centre of the chest, one on top of the other, arms straight."),
    "push":     ("बीप के साथ तेज़ी से और गहराई से दबाइए। रुकिए मत।", "Press down firmly and quickly with every beep. Don't stop."),
    "faster":   ("थोड़ा तेज़।", "A bit faster."),
    "slower":   ("थोड़ा धीरे।", "A bit slower."),
    "keepgoing":("बहुत अच्छे, ऐसे ही। मदद आ रही है।", "Well done, keep going. Help is coming."),
    # Five different encouragements, played in turn, never the same twice in a row.
    "keep2":    ("सही चल रहा है। हर दबाव से दिमाग़ तक खून पहुँच रहा है।", "That's right. Every push is moving blood to the brain."),
    "keep3":    ("रुकिए मत। छाती को हर बार पूरा ऊपर आने दीजिए।", "Don't stop. Let the chest come all the way back up each time."),
    "keep4":    ("शाबाश। बाँहें सीधी, कंधे हाथों के ऊपर।", "Good work. Arms straight, shoulders over your hands."),
    "keep5":    ("आप अकेले नहीं हैं, मदद रास्ते में है। दबाते रहिए।", "You're not alone, help is on the way. Keep pushing."),
    "swap":     ("थक गए हों तो किसी और से हाथ बदलिए, रुकावट कम से कम।", "If you're tired, swap with someone else. Keep the pause short."),
}
only = set(sys.argv[2:])  # optional: regenerate just these keys
for key, (hi, en) in lines.items():
    if only and key not in only: continue
    for lang, text, code in (("hi", hi, "hi-IN"), ("en", en, "en-IN")):
        r = polly.synthesize_speech(Engine="neural", VoiceId="Kajal", LanguageCode=code, OutputFormat="mp3", Text=text)
        (out / lang / f"{key}.mp3").write_bytes(r["AudioStream"].read())
print("clips ok")
