# Webtermark

Webtermark adalah toolkit PDF yang berjalan di browser. Pilih Watermark, Edit PDF, Arrange, Split, Merge, atau OCR dari navigasi. Semua dokumen, perubahan, dan hasil sementara berada dalam sesi tab.

## Jalankan di komputer

Gunakan Node.js 22.13 atau lebih baru dan jalankan perintah ini dari folder proyek.

```sh
npm ci
npm start
```

Buka alamat lokal yang dicetak di terminal. Jalankan `npm run build` untuk menyiapkan folder `dist/` bagi hosting statis.

Jalankan `npm test` untuk menguji pengolahan halaman dan lapisan teks PDF. Build statis menyertakan rute `/ocr`, worker, WebAssembly, model Indonesia dan Inggris, serta font ekspor. Netlify dapat menerbitkan folder `dist/` dengan konfigurasi proyek yang ada.

## Gunakan editor

1. Pilih atau seret beberapa PDF ke daftar dokumen.
2. Atur teks atau logo PNG/JPG. Tekan **Enter** di kolom teks untuk menambah baris, lalu sesuaikan **Jarak antarbaris**. Pratinjau bisa berpindah antarfile dan halaman. Seret watermark untuk memindahkannya, lalu gunakan pegangan untuk mengubah ukuran dan rotasi. Klik ganda pada watermark teks untuk mengedit tulisannya.
3. Pilih semua halaman, halaman pertama, halaman terakhir, atau sebuah rentang. Rentang `1, 3-5, 8-` mencakup halaman 1, 3 sampai 5, dan halaman 8 hingga akhir pada setiap PDF.
4. Terapkan watermark, lalu unduh hasil sebagai PDF atau ZIP. File yang gagal diproses muncul di daftar hasil dengan alasan kegagalannya.

## Gunakan Edit PDF

1. Buka **Edit PDF** dan pilih satu PDF. Untuk formulir interaktif, klik field pada pratinjau dan isi langsung. Pilihan, radio, dan kotak centang dapat diisi di halaman.
2. Untuk formulir cetak atau scan, pilih **Tambah teks**, klik posisi di halaman, lalu isi teks dan atur ukuran hurufnya.
3. Pilih **Ubah teks** untuk mengganti atau menghapus potongan teks digital. Dialog menampilkan font yang terdeteksi. Editor memakai font asli jika mendukung teks pengganti dan mencocokkan gaya font saat dibutuhkan pengganti. Penggantian mengikuti posisi dan ruang yang tersedia pada potongan yang dipilih. Dari tab Perbandingan di OCR, tombol **Buka Edit PDF** membuka dokumen digital di editor.
4. Pilih **Tanda tangan**, lalu gambar dengan mouse atau jari, unggah PNG, JPG, atau WebP, atau ketik nama. Pilih **Gunakan tanda tangan**, lalu klik posisi di halaman. Tanda tangan bisa digeser, diubah ukurannya, dan ditempatkan kembali di halaman lain dalam dokumen yang sama.
5. Pilih **Unduh PDF** untuk menyimpan salinan. Tanda tangan tertanam sebagai gambar. Field formulir yang diisi tetap interaktif, dan teks tambahan serta teks digital pengganti dapat dipilih di PDF hasil.

## Gunakan Arrange, Split, dan Merge

- **Arrange** menata, memutar, menyalin, atau menghapus halaman. Seret pegangan halaman, gunakan tombol maju dan mundur, atau klik pegangan untuk memilih posisi tujuan.
- **Split** menerima rentang, membuat satu file per halaman, membagi per jumlah halaman, atau mengekspor halaman terpilih menjadi satu PDF. Hasil dengan beberapa file tersedia dalam ZIP.
- **Merge** memasukkan PDF yang dipilih ke daftar dan menampilkan masalah di baris file terkait. Hapus file yang bermasalah sebelum menggabungkan dokumen. Secara bawaan, ukuran semua halaman mengikuti halaman pertama dan isi tetap proporsional. Pilih **Presentasi (16:9)** atau **Pertahankan ukuran asli** pada pengaturan ukuran hasil. Urutkan dengan pegangan, tombol posisi, atau nama file. File yang sama dapat muncul beberapa kali.
- **Lanjutkan dengan alat lainnya** menyalurkan hasil yang dipilih ke alat berikutnya dalam tab yang sama.

Merge juga dapat membaca PDF terenkripsi yang terbuka tanpa sandi dan memberikan izin penuh untuk pembuatan salinan. Untuk PDF yang memerlukan sandi atau membatasi izin, gunakan salinan yang boleh digabungkan dari pemilik dokumen. Arrange, Split, dan Merge menerima PDF bertanda tangan digital sebagai sumber untuk salinan. Pilih **Buat salinan** saat mengekspor. Hasil menyertakan tampilan tanda tangan yang tersedia sebagai anotasi statis. Simpan PDF asli untuk verifikasi tanda tangan digital. PDF dengan formulir isian interaktif atau XFA memerlukan alat yang mendukung formulir. Pengaturan tingkat dokumen yang terdeteksi ditampilkan sebagai catatan sebelum pemrosesan. Kapasitas pemrosesan bergantung pada memori browser dan perangkat.

## Gunakan OCR

1. Masukkan satu atau beberapa PDF, JPG, JPEG, PNG, atau WebP. Pilih mode, bahasa, kualitas, dan rentang halaman. Mode Otomatis mendeteksi teks digital dan scan per halaman. Pilih Ekstrak Teks Digital untuk membaca lapisan teks yang sudah ada.
2. Jalankan OCR dan periksa hasil melalui Hasil Teks atau Perbandingan. Suntingan bebas berlaku untuk TXT. Koreksi kata di Perbandingan mempertahankan posisi pada lapisan pencarian PDF.
3. Unduh TXT atau Searchable PDF, satukan hasil dalam ZIP, atau kirim PDF ke alat lain di tab yang sama. Ekspor PDF menyertakan halaman asli secara default. Paksa OCR pada halaman yang sudah memiliki lapisan teks memerlukan pilihan rekonstruksi gambar agar ekspor dapat mengganti lapisan tersebut.

Untuk mengganti tulisan yang terlihat pada halaman PDF scan berlatar polos, aktifkan **Edit Tampilan PDF** di tab **Perbandingan**. Pilih kata, terapkan teks pengganti, lalu pilih **Unduh PDF dengan Perubahan** di panel ekspor. PDF hasil menyertakan semua halaman, dan teks pengganti dapat dicari dan disalin.

Dokumen dan hasil diproses di browser. Worker mengambil model bahasa dari host Webtermark dan browser dapat menyimpan model untuk pemakaian ulang. Dokumen yang diunduh tersimpan di lokasi pilihan pengguna. Pembukaan aplikasi dan pemuatan aset awal membutuhkan koneksi ke host.

OCR ditujukan untuk teks cetak Indonesia dan Inggris. Scan buram, tulisan tangan, tabel, dan kolom kompleks perlu ditinjau. Lapisan OCR PDF mendukung aksara Latin yang tersedia di font ekspor. PDF bersandi harus dibuka kuncinya terlebih dahulu. Formulir XFA dinamis dan rekonstruksi PDF berformulir interaktif belum didukung. Perubahan isi PDF dapat membatalkan tanda tangan digital.
