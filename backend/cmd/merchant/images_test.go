package main

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func TestNormalizeMerchantImageProducesAVIF(t *testing.T) {
	source := image.NewRGBA(image.Rect(0, 0, 3, 2))
	source.Set(0, 0, color.RGBA{R: 220, G: 30, B: 40, A: 255})

	var input bytes.Buffer
	if err := png.Encode(&input, source); err != nil {
		t.Fatalf("encode source PNG: %v", err)
	}

	converted, err := normalizeMerchantImage(input.Bytes())
	if err != nil {
		t.Fatalf("normalize PNG: %v", err)
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(converted))
	if err != nil {
		t.Fatalf("decode converted AVIF config: %v", err)
	}
	if format != "avif" {
		t.Fatalf("converted format = %q, want avif", format)
	}
	if config.Width != 3 || config.Height != 2 {
		t.Fatalf("converted dimensions = %dx%d, want 3x2", config.Width, config.Height)
	}
	if _, decodedFormat, err := image.Decode(bytes.NewReader(converted)); err != nil {
		t.Fatalf("decode converted AVIF: %v", err)
	} else if decodedFormat != "avif" {
		t.Fatalf("decoded format = %q, want avif", decodedFormat)
	}
}

func TestNormalizeMerchantImageRejectsSVG(t *testing.T) {
	_, err := normalizeMerchantImage([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
	if !errors.Is(err, errUnsupportedMerchantImage) {
		t.Fatalf("normalize SVG error = %v, want unsupported image format", err)
	}
}

func TestValidateMerchantImageConfig(t *testing.T) {
	tests := []struct {
		name   string
		config image.Config
		valid  bool
	}{
		{name: "within limits", config: image.Config{Width: 4000, Height: 4000}, valid: true},
		{name: "too many pixels", config: image.Config{Width: 4001, Height: 4000}},
		{name: "dimension too wide", config: image.Config{Width: merchantMaxImageDimension + 1, Height: 1}},
		{name: "zero dimension", config: image.Config{Width: 10, Height: 0}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateMerchantImageConfig(test.config)
			if (err == nil) != test.valid {
				t.Fatalf("validateMerchantImageConfig(%dx%d) error = %v, valid = %t", test.config.Width, test.config.Height, err, test.valid)
			}
		})
	}
}

func TestValidMerchantImageStorage(t *testing.T) {
	if !validMerchantImageStorage("0123456789abcdef0123456789abcdef", "0123456789abcdef0123456789abcdef.avif", "image/avif") {
		t.Fatal("valid AVIF storage metadata was rejected")
	}
	if validMerchantImageStorage("0123456789abcdef0123456789abcdef", "../image.avif", "image/avif") {
		t.Fatal("path traversal storage key was accepted")
	}
	if validMerchantImageStorage("0123456789abcdef0123456789abcdef", "0123456789abcdef0123456789abcdef.avif", "image/png") {
		t.Fatal("mismatched content type was accepted")
	}
}
