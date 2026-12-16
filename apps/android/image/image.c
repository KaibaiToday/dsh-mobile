// Standalone API29 executable; public API30 codec symbols are resolved at runtime.
#include <android/api-level.h>
#include <android/bitmap.h>
#include <android/data_space.h>
#include <android/imagedecoder.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <unistd.h>
#include <zlib.h>
#define IMAGE_MAX_INPUT (50u * 1024u * 1024u)
#define MAX_RASTER (96u * 1024u * 1024u)
#define MAX_OUTPUT (64u * 1024u * 1024u)
static const char *failure = "INVALID_IMAGE";
static void fail(const char *code) { printf("{%cerror%c:%c%s%c}\n", 34,34,34,code,34); exit(1); }
static uint32_t be32(const unsigned char *p) { return (uint32_t)p[0]<<24 | (uint32_t)p[1]<<16 | (uint32_t)p[2]<<8 | p[3]; }
static unsigned be16(const unsigned char *p) { return (unsigned)p[0]<<8 | p[1]; }
static size_t number(const char *s) { char *end; errno=0; unsigned long long v=strtoull(s,&end,10); if(errno || !*s || *end || *s=='-' || !v || v>SIZE_MAX) fail("EINVAL"); return (size_t)v; }
typedef struct { unsigned w,h; bool alpha,metadata,other_depth,other_space; const char *mime; } Facts;
static bool png(const unsigned char *p,size_t n,Facts *f) {
    if(n<33 || memcmp(p,"\x89PNG\r\n\x1a\n",8)) return false;
    size_t at=8; bool ihdr=false,idat=false,end_idat=false,iend=false;
    while(at<n) {
        if(n-at<12) return false;
        uint32_t len=be32(p+at); const unsigned char *type=p+at+4,*data=p+at+8;
        if(len>n-at-12) return false;
        uLong crc=crc32(0,type,4); crc=crc32(crc,data,len);
        if((uint32_t)crc!=be32(data+len)) return false;
        if(!memcmp(type,"IHDR",4)) {
            if(ihdr || at!=8 || len!=13) return false;
            f->w=be32(data); f->h=be32(data+4); f->other_depth=data[8]!=8;
            unsigned ct=data[9]; if(ct!=0 && ct!=2 && ct!=3 && ct!=4 && ct!=6) return false;
            f->alpha=ct==4 || ct==6; ihdr=true;
        } else if(!memcmp(type,"IDAT",4)) { if(!ihdr || end_idat) return false; idat=true; }
        else {
            if(idat) end_idat=true;
            if(!memcmp(type,"IEND",4)) { if(len || !idat) return false; iend=true; at+=12; break; }
            if(!memcmp(type,"acTL",4) || !memcmp(type,"fcTL",4) || !memcmp(type,"fdAT",4)) fail("ENOTSUP");
            if(!memcmp(type,"eXIf",4)) fail("ENOTSUP");
            if(!memcmp(type,"tRNS",4)) f->alpha=true;
            else if(!memcmp(type,"iCCP",4)) { f->other_space=true; f->metadata=true; }
            else if(!memcmp(type,"gAMA",4)) { if(len!=4) return false; if(be32(data)!=45455) f->other_space=true; }
            else if(!memcmp(type,"cHRM",4)) { f->other_space=true; f->metadata=true; }
            else if(memcmp(type,"PLTE",4) && memcmp(type,"sRGB",4)) {
                if(!(type[0]&32)) return false;
                f->metadata=true;
            }
        }
        at+=(size_t)len+12;
    }
    f->mime="image/png"; return ihdr && idat && iend && at==n && f->w && f->h;
}
static bool jpeg(const unsigned char *p,size_t n,Facts *f) {
    if(n<4 || p[0]!=255 || p[1]!=216) return false;
    size_t at=2; bool sof=false,sos=false;
    while(at<n) {
        if(p[at++]!=255) return false;
        while(at<n && p[at]==255) at++;
        if(at==n) return false;
        unsigned marker=p[at++];
        if(marker==217) { f->mime="image/jpeg"; return sof && sos && at==n && f->w && f->h; }
        if(marker==0 || marker==216 || (marker>=208 && marker<=215)) return false;
        if(n-at<2) return false;
        unsigned len=be16(p+at); if(len<2 || len>n-at) return false;
        const unsigned char *data=p+at+2; size_t size=len-2;
        if(marker==192 || marker==194) {
            if(sof || size<6) return false;
            f->other_depth=data[0]!=8; f->h=be16(data+1); f->w=be16(data+3);
            if(data[5]!=1 && data[5]!=3) fail("ENOTSUP");
            sof=true;
        } else if(marker>=192 && marker<=207 && marker!=196 && marker!=200 && marker!=204) fail("ENOTSUP");
        if(marker==225) fail("ENOTSUP"); // EXIF/XMP need independently verified orientation support.
        if(marker>=224 && marker<=239 && marker!=224) { f->metadata=true; if(marker==226) f->other_space=true; }
        if(marker==254) f->metadata=true;
        at+=len;
        if(marker==218) {
            if(!sof) return false;
            sos=true;
            while(at<n) {
                if(p[at++]!=255) continue;
                size_t start=at-1; while(at<n && p[at]==255) at++;
                if(at==n) return false;
                unsigned m=p[at]; if(m==0 || (m>=208 && m<=215)) {at++;continue;}
                at=start;break;
            }
        }
    }
    return false;
}
#define SYMBOL(ret,name,args) static ret (*fn_##name) args
SYMBOL(int,AImageDecoder_createFromBuffer,(const void *,size_t,AImageDecoder **));
SYMBOL(void,AImageDecoder_delete,(AImageDecoder *));
SYMBOL(const AImageDecoderHeaderInfo *,AImageDecoder_getHeaderInfo,(const AImageDecoder *));
SYMBOL(int32_t,AImageDecoderHeaderInfo_getWidth,(const AImageDecoderHeaderInfo *));
SYMBOL(int32_t,AImageDecoderHeaderInfo_getHeight,(const AImageDecoderHeaderInfo *));
SYMBOL(int,AImageDecoder_setAndroidBitmapFormat,(AImageDecoder *,int32_t));
SYMBOL(int,AImageDecoder_setDataSpace,(AImageDecoder *,int32_t));
SYMBOL(int,AImageDecoder_setTargetSize,(AImageDecoder *,int32_t,int32_t));
SYMBOL(size_t,AImageDecoder_getMinimumStride,(AImageDecoder *));
SYMBOL(int,AImageDecoder_decodeImage,(AImageDecoder *,void *,size_t,size_t));
SYMBOL(int,AndroidBitmap_compress,(const AndroidBitmapInfo *,int32_t,const void *,int32_t,int32_t,void *,bool (*)(void *,const void *,size_t)));
#define LOAD(name) do { *(void **)(&fn_##name)=dlsym(lib,#name); if(!fn_##name) fail("ENOTSUP"); } while(0)
static void load_codec(void) {
    if(android_get_device_api_level()<30) fail("ENOTSUP");
    void *lib=dlopen("libjnigraphics.so",RTLD_NOW|RTLD_LOCAL); if(!lib) fail("ENOTSUP");
    LOAD(AImageDecoder_createFromBuffer); LOAD(AImageDecoder_delete); LOAD(AImageDecoder_getHeaderInfo);
    LOAD(AImageDecoderHeaderInfo_getWidth); LOAD(AImageDecoderHeaderInfo_getHeight);
    LOAD(AImageDecoder_setAndroidBitmapFormat); LOAD(AImageDecoder_setDataSpace); LOAD(AImageDecoder_setTargetSize);
    LOAD(AImageDecoder_getMinimumStride); LOAD(AImageDecoder_decodeImage); LOAD(AndroidBitmap_compress);
}
typedef struct { int fd; size_t bytes; } Sink;
static bool output(void *ctx,const void *data,size_t n) {
    Sink *s=ctx; if(n>MAX_OUTPUT-s->bytes) {failure="EFBIG";return false;}
    const unsigned char *p=data; size_t at=0;
    while(at<n) { ssize_t k=write(s->fd,p+at,n-at); if(k<0 && errno==EINTR) continue; if(k<=0) {failure="EIO";return false;} at+=(size_t)k; }
    s->bytes+=n; return true;
}
// Platform encoders may add ICC/text chunks; remove them from already encoded sRGB pixels.
static bool strip_output(const char *path, bool is_png) {
    int fd=open(path,O_RDWR|O_NOFOLLOW|O_CLOEXEC); if(fd<0)return false;
    struct stat st; if(fstat(fd,&st) || st.st_size<1 || st.st_size>MAX_OUTPUT){close(fd);return false;}
    size_t n=(size_t)st.st_size; unsigned char *p=malloc(n); if(!p){close(fd);return false;}
    size_t at=0; while(at<n){ssize_t k=read(fd,p+at,n-at);if(k<=0){free(p);close(fd);return false;}at+=(size_t)k;}
    size_t src=is_png?8:2,dst=src;
    while(src<n) {
        if(is_png) {
            if(n-src<12)goto bad;
            size_t len=(size_t)be32(p+src)+12; if(len>n-src)goto bad;
            const unsigned char *type=p+src+4;
            bool keep=!(type[0]&32) || !memcmp(type,"tRNS",4);
            if(keep){memmove(p+dst,p+src,len);dst+=len;} src+=len;
        } else {
            if(n-src<4 || p[src]!=255)goto bad;
            unsigned marker=p[src+1];
            if(marker==218){memmove(p+dst,p+src,n-src);dst+=n-src;src=n;break;}
            size_t len=(size_t)be16(p+src+2)+2;if(len<4 || len>n-src)goto bad;
            if(!((marker>=225 && marker<=239)||marker==254)){memmove(p+dst,p+src,len);dst+=len;}src+=len;
        }
    }
    if(lseek(fd,0,SEEK_SET)<0)goto bad;
    at=0;while(at<dst){ssize_t k=write(fd,p+at,dst-at);if(k<=0)goto bad;at+=(size_t)k;}
    if(ftruncate(fd,(off_t)dst) || fsync(fd))goto bad;
    free(p);close(fd);return true;
bad: free(p);close(fd);return false;
}
int main(int argc,char **argv) {
    // No input-controlled shell, filenames or text are reflected into the protocol.
    // Android allocators reserve large virtual arenas; enforce raster bytes explicitly instead of RLIMIT_AS.
    umask(0077);
    struct rlimit cpu={25,25}; setrlimit(RLIMIT_CPU,&cpu);
    if(argc!=5 && argc!=10) fail("EINVAL");
    bool transform=!strcmp(argv[1],"transform"); if(!transform && strcmp(argv[1],"inspect")) fail("EINVAL");
    if((transform && argc!=10) || (!transform && argc!=5)) fail("EINVAL");
    load_codec(); size_t max_pixels=number(argv[3]),max_dimension=number(argv[4]);
    int fd=open(argv[2],O_RDONLY|O_CLOEXEC|O_NOFOLLOW); if(fd<0) fail("EACCES");
    struct stat st; if(fstat(fd,&st) || !S_ISREG(st.st_mode) || st.st_size<1 || st.st_size>IMAGE_MAX_INPUT) fail("IMAGE_TOO_LARGE");
    size_t n=(size_t)st.st_size; unsigned char *bytes=malloc(n); if(!bytes) fail("ENOMEM");
    size_t pos=0; while(pos<n) { ssize_t k=read(fd,bytes+pos,n-pos); if(k<0 && errno==EINTR)continue; if(k<=0)fail("EIO"); pos+=(size_t)k; } close(fd);
    Facts facts={0}; bool valid=false;
    if(n>=8 && !memcmp(bytes,"\x89PNG\r\n\x1a\n",8)) valid=png(bytes,n,&facts);
    else if(n>=2 && bytes[0]==255 && bytes[1]==216) valid=jpeg(bytes,n,&facts);
    else fail("ENOTSUP");
    if(!valid) fail("INVALID_IMAGE");
    if(facts.w>max_dimension || facts.h>max_dimension) fail("IMAGE_DIMENSION_TOO_LARGE");
    if(facts.w>max_pixels/facts.h || facts.w>MAX_RASTER/4/facts.h) fail("IMAGE_TOO_MANY_PIXELS");
    AImageDecoder *decoder=NULL;
    if(fn_AImageDecoder_createFromBuffer(bytes,n,&decoder)!=0 || !decoder) fail("INVALID_IMAGE");
    const AImageDecoderHeaderInfo *header=fn_AImageDecoder_getHeaderInfo(decoder);
    if(fn_AImageDecoderHeaderInfo_getWidth(header)!=(int32_t)facts.w || fn_AImageDecoderHeaderInfo_getHeight(header)!=(int32_t)facts.h) fail("ENOTSUP");
    unsigned w=facts.w,h=facts.h; int quality=85,format=ANDROID_BITMAP_COMPRESS_FORMAT_PNG;
    if(transform) {
        size_t tw=number(argv[6]),th=number(argv[7]),q=number(argv[9]);
        if(tw>w || th>h || q>100) fail("EINVAL"); w=(unsigned)tw; h=(unsigned)th; quality=(int)q;
        if(!strcmp(argv[8],"image/jpeg")) { if(facts.alpha) fail("ENOTSUP"); format=ANDROID_BITMAP_COMPRESS_FORMAT_JPEG; }
        else if(strcmp(argv[8],"image/png")) fail("ENOTSUP");
    }
    if(fn_AImageDecoder_setAndroidBitmapFormat(decoder,ANDROID_BITMAP_FORMAT_RGBA_8888)!=0 || fn_AImageDecoder_setDataSpace(decoder,ADATASPACE_SRGB)!=0) fail("ENOTSUP");
    if(transform && fn_AImageDecoder_setTargetSize(decoder,(int32_t)w,(int32_t)h)!=0) fail("ENOTSUP");
    size_t stride=fn_AImageDecoder_getMinimumStride(decoder); if(stride<(size_t)w*4 || stride>MAX_RASTER/h) fail("IMAGE_TOO_MANY_PIXELS");
    size_t raster_size=stride*h; void *raster=malloc(raster_size); if(!raster) fail("ENOMEM");
    if(fn_AImageDecoder_decodeImage(decoder,raster,stride,raster_size)!=ANDROID_IMAGE_DECODER_SUCCESS) fail("INVALID_IMAGE");
    fn_AImageDecoder_delete(decoder); free(bytes);
    if(transform) {
        int out=open(argv[5],O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600); if(out<0) fail("EACCES");
        Sink sink={out,0}; AndroidBitmapInfo info={w,h,(uint32_t)stride,ANDROID_BITMAP_FORMAT_RGBA_8888,facts.alpha?ANDROID_BITMAP_FLAGS_ALPHA_PREMUL:ANDROID_BITMAP_FLAGS_ALPHA_OPAQUE};
        int result=fn_AndroidBitmap_compress(&info,ADATASPACE_SRGB,raster,format,quality,&sink,output);
        int synced=fsync(out); int closed=close(out);
        if(result!=ANDROID_BITMAP_RESULT_SUCCESS || synced || closed || !sink.bytes) {unlink(argv[5]);fail(failure);}
        free(raster); raster=NULL;
        if(!strip_output(argv[5],format==ANDROID_BITMAP_COMPRESS_FORMAT_PNG)) {unlink(argv[5]);fail("EIO");}
        struct stat encoded; if(stat(argv[5],&encoded)) fail("EIO");
        printf("{%cbytes%c:%zu}\n",34,34,(size_t)encoded.st_size);
    } else {
        printf("{\"mediaType\":\"%s\",\"width\":%u,\"height\":%u,\"frames\":1,\"hasAlpha\":%s,\"hasMetadata\":%s,\"depth\":\"%s\",\"space\":\"%s\"}\n",facts.mime,w,h,facts.alpha?"true":"false",facts.metadata?"true":"false",facts.other_depth?"other":"uchar",facts.other_space?"other":"srgb");
    }
    free(raster); return 0;
}
