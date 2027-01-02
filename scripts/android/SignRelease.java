import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.zip.ZipFile;

// Offline only. The certificate has to match the independently verified APK.
// The only output is the public signature of the canonical release description.
class SignRelease {
    public static void main(String[] args) throws Exception {
        byte[] payload = System.in.readNBytes(4097);
        if (args.length != 3 || payload.length == 0 || payload.length > 4096)
            throw new IllegalArgumentException("Invalid release input");
        try (ZipFile apk = new ZipFile(args[1])) {
            var entry = apk.getEntry("assets/android-build.json");
            if (entry == null) throw new SecurityException("Missing build identity");
            try (InputStream input = apk.getInputStream(entry)) {
                if (!Arrays.equals(input.readNBytes(2048), args[2].getBytes(StandardCharsets.UTF_8)))
                    throw new SecurityException("Different site or CDN");
            }
        }
        Path keys = Path.of(".private", "android");
        char[] password = Files.readString(keys.resolve("local-preview.pass")).trim().toCharArray();
        try (InputStream stream = Files.newInputStream(keys.resolve("local-preview.p12"))) {
            KeyStore store = KeyStore.getInstance("PKCS12");
            store.load(stream, password);
            var cert = store.getCertificate("preview");
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
            if (!MessageDigest.isEqual(digest, HexFormat.of().parseHex(args[0])))
                throw new SecurityException("Different signing key");
            Signature signer = Signature.getInstance("SHA256withRSA");
            signer.initSign((PrivateKey) store.getKey("preview", password));
            signer.update(payload);
            byte[] signature = signer.sign();
            signer.initVerify(cert);
            signer.update(payload);
            if (!signer.verify(signature)) throw new SecurityException("Invalid signature");
            System.out.print(Base64.getEncoder().encodeToString(signature));
        } finally {
            Arrays.fill(password, '\0');
        }
    }
}
