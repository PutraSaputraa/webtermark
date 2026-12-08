# Webtermark

Webtermark adalah toolkit PDF yang berjalan di browser. Pilih Watermark, Arrange, Split, atau Merge dari navigasi. Semua dokumen, perubahan, dan hasil sementara berada dalam sesi tab.

## Jalankan di komputer

Gunakan Node.js 22.13 atau lebih baru dan jalankan perintah ini dari folder proyek.

```sh
npm ci
npm start
```

Buka alamat lokal yang dicetak di terminal. Jalankan `npm run build` untuk menyiapkan folder `dist/` bagi hosting statis.

Jalankan `npm test` untuk menguji pengolahan urutan halaman, rotasi, pemisahan, dan penggabungan PDF.

## Gunakan editor

1. Pilih atau seret beberapa PDF ke daftar dokumen.
2. Atur teks atau logo PNG/JPG. Pratinjau bisa berpindah antarfile dan halaman. Seret watermark untuk memindahkannya, lalu gunakan pegangan untuk mengubah ukuran dan rotasi. Klik ganda pada watermark teks untuk mengedit tulisannya.
3. Pilih semua halaman, halaman pertama, halaman terakhir, atau sebuah rentang. Rentang `1, 3-5, 8-` mencakup halaman 1, 3 sampai 5, dan halaman 8 hingga akhir pada setiap PDF.
4. Terapkan watermark, lalu unduh hasil sebagai PDF atau ZIP. File yang gagal diproses muncul di daftar hasil dengan alasan kegagalannya.

## Gunakan Arrange, Split, dan Merge

- **Arrange** menata, memutar, menyalin, atau menghapus halaman. Seret pegangan halaman, gunakan tombol maju dan mundur, atau klik pegangan untuk memilih posisi tujuan.
- **Split** menerima rentang, membuat satu file per halaman, membagi per jumlah halaman, atau mengekspor halaman terpilih menjadi satu PDF. Hasil dengan beberapa file tersedia dalam ZIP.
- **Merge** menggabungkan PDF sesuai daftar. Urutkan dengan pegangan, tombol posisi, atau nama file. File yang sama dapat muncul beberapa kali.
- **Lanjutkan dengan alat lainnya** menyalurkan hasil yang dipilih ke alat berikutnya dalam tab yang sama.

PDF bersandi perlu dibuka kuncinya sebelum diproses. Arrange, Split, dan Merge memerlukan PDF tanpa formulir interaktif atau tanda tangan digital. Hasil ketiga alat menyalin halaman, dan pengaturan tingkat dokumen yang terdeteksi ditampilkan sebagai catatan sebelum pemrosesan. Kapasitas pemrosesan bergantung pada memori browser dan perangkat.
